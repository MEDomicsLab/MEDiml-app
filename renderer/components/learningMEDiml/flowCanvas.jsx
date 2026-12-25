import { confirmDialog } from "primereact/confirmdialog"
import { useCallback, useContext, useEffect, useMemo, useState } from "react"
import { flushSync } from "react-dom"
import { toast } from "react-toastify"

// Import utilities
import uuid from "react-native-uuid"
import { downloadFile, loadJsonSync, processBatchSettings } from "../../utilities/fileManagementUtils.js"
import { requestBackend } from "../../utilities/requests.js"
import { updateHasWarning } from "../flow/node.jsx"
import ProgressBarRequests from "../generalPurpose/progressBarRequests.jsx"
import { getCollectionData, overwriteMEDDataObjectContent } from "../mongoDB/mongoDBUtils.js"


// Workflow imports
import { useEdgesState, useNodesState, useReactFlow } from "reactflow"
import { FlowFunctionsContext } from "../flow/context/flowFunctionsContext.jsx"
import { FlowInfosContext } from "../flow/context/flowInfosContext.jsx"
import { FlowResultsContext } from "../flow/context/flowResultsContext.jsx"
import WorkflowBase from "../flow/workflowBase.jsx"
import { ErrorRequestContext } from "../generalPurpose/errorRequestContext.jsx"
import { PageInfosContext } from "../mainPages/moduleBasics/pageInfosContext.jsx"
import { MEDDataObject } from "../workspace/NewMedDataObject.js"
import { useMEDDataStore } from "../workspace/useMEDData.js"
import { WorkspaceContext } from "../workspace/workspaceContext.jsx"

// Import node types
import Analyze from "./nodes/Analyze.jsx"
import Cleaning from "./nodes/Cleaning.jsx"
import Data from "./nodes/Data.jsx"
import Design from "./nodes/Design.jsx"
import FeatureReduction from "./nodes/FeatureReduction.jsx"
import Normalization from "./nodes/Normalization.jsx"
import RadiomicsLearner from "./nodes/RadiomicsLearner.jsx"
import Split from "./nodes/Split.jsx"
import BoxNode from "./nodes/boxNode.jsx"

// Import node parameters
import nodesParams from "../../public/setupVariables/allNodesParams.jsx"

// Import buttons
import BtnDiv from "../flow/btnDiv.jsx"

// Static functions used in the workflow
import { deepCopy } from "../../utilities/staticFunctions.js"

// Useful libraries
import { useRef } from "react"

const staticNodesParams = nodesParams // represents static nodes parameters

// Identifies the .json files exported by the learning module, to be shared between MEDiml users
const SCENE_FILE_FORMAT = "mediml-learning-scene"
const SCENE_FILE_VERSION = 1

// Key of a node in nodesParams.learningMEDiml, as used by updateScene to restore its setupParam
const getSetupParamKey = (node) => node.name?.toLowerCase().replaceAll(" ", "_").replaceAll("-", "_")

/**
 * @param {Object} node node of a loaded, imported or default scene (its setupParam is not saved)
 * @description
 * Restores the setupParam of the node. The nodes display setupParam.possibleSettings.defaultSettings but save and
 * run with internal.settings: both are the same object for a new node (see addSpecificToNode), and must be again
 * for a loaded node. Otherwise the node displays the default settings while it keeps, saves and runs its own ones.
 * The settings missing from the node (e.g. added since the scene was saved) take their default value.
 */
const restoreSetupParam = (node) => {
  const setupParam = deepCopy(staticNodesParams.learningMEDiml[getSetupParamKey(node)])
  node.data.setupParam = setupParam
  const defaultSettings = setupParam?.possibleSettings?.defaultSettings
  if (!defaultSettings || !node.data.internal) return
  node.data.internal.settings = mergeSettings(defaultSettings, node.data.internal.settings)
}

/**
 * @param {Object} target settings receiving the values (modified in place)
 * @param {Object} source settings whose values are kept
 * @returns {Object} target, with the values of source merged into its nested objects (arrays are replaced)
 */
const mergeSettings = (target, source) => {
  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
  Object.entries(source || {}).forEach(([key, value]) => {
    target[key] = isPlainObject(value) && isPlainObject(target[key]) ? mergeSettings(target[key], value) : value
  })
  return target
}

// Guiding boxes added to every scene: each node must be placed inside the box of its section
// (see section in learningMEDimlNodesParams). The Analyze node is the analysis step, it has no box.
const GUIDING_BOXES = [
  { id: "box-initialization", name: "Initialization", section: "initialization", position: { x: 0, y: 0 }, size: { width: 800, height: 600 } },
  { id: "box-training", name: "Training", section: "machine learning", position: { x: 850, y: 0 }, size: { width: 1200, height: 600 } }
]
const ANALYZE_NODE_POSITION = { x: 2100, y: 250 } // default position of the Analyze node, right of the Training box
const BOX_SIDEBAR_WIDTH = 60 // width of the box's label sidebar, nodes cannot be placed over it (see nodes/boxNode.jsx)
const BOX_COLORS = {
  valid: { borderColor: "rgba(173, 230, 150, 0.8)", selectedBorderColor: "rgb(255, 187, 0)" },
  invalid: { borderColor: "rgba(255, 0, 0, 0.8)", selectedBorderColor: "rgb(255, 0, 0)" }
}

const isBoxNode = (node) => node.type === "boxNode"

const createBoxNode = ({ id, name, position, size }) => ({
  id,
  type: "boxNode",
  name,
  position: { ...position },
  draggable: false, // the nodes inside a box do not follow it
  deletable: false,
  selectable: true, // selecting the box shows its resizer
  zIndex: -1001, // the box is displayed under the nodes, even when selected (reactflow adds 1000 to the zIndex of selected nodes)
  data: {
    id,
    size,
    internal: { name, type: "box", subflowId: "MAIN", hasWarning: { state: false }, ...BOX_COLORS.valid }
  }
})

const getNodeRect = (node) => ({
  x: node.position.x,
  y: node.position.y,
  width: node.width ?? node.data.size?.width ?? 0,
  height: node.height ?? node.data.size?.height ?? 0
})

const rectsIntersect = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const isInsideBox = (rect, box) =>
  rect.x >= box.x + BOX_SIDEBAR_WIDTH && rect.x + rect.width <= box.x + box.width && rect.y >= box.y && rect.y + rect.height <= box.y + box.height

/**
 * @param {Array} nodes nodes of the scene
 * @returns {{invalidBoxIds: Set<String>, misplacedNodes: Array<{node: Object, box: Object}>}}
 * the boxes containing a node of another section, and the nodes that are not fully inside the box of their section
 */
const getPlacementErrors = (nodes) => {
  const boxes = nodes.filter(isBoxNode)
  const invalidBoxIds = new Set()
  const misplacedNodes = []
  nodes.forEach((node) => {
    if (isBoxNode(node) || node.hidden) return
    const rect = getNodeRect(node)
    const sectionBoxId = GUIDING_BOXES.find((box) => box.section === node.data.setupParam?.section?.toLowerCase())?.id
    const sectionBox = boxes.find((box) => box.id === sectionBoxId)
    boxes.forEach((box) => {
      if (box !== sectionBox && rectsIntersect(rect, getNodeRect(box))) invalidBoxIds.add(box.id)
    })
    if (sectionBox && !isInsideBox(rect, getNodeRect(sectionBox))) misplacedNodes.push({ node, box: sectionBox })
  })
  return { invalidBoxIds, misplacedNodes }
}

/**
 * @param {Array} nodes nodes of the scene
 * @returns {Array} the nodes with the boxes colored red if they contain a wrong node, and the misplaced nodes
 * flagged with the "misplaced" class. The same array is returned if nothing changed.
 */
const applyPlacementErrors = (nodes) => {
  const { invalidBoxIds, misplacedNodes } = getPlacementErrors(nodes)
  const misplacedIds = new Set(misplacedNodes.map(({ node }) => node.id))
  let hasChanged = false
  const newNodes = nodes.map((node) => {
    if (isBoxNode(node)) {
      const colors = invalidBoxIds.has(node.id) ? BOX_COLORS.invalid : BOX_COLORS.valid
      if (node.data.internal.borderColor === colors.borderColor) return node
      hasChanged = true
      return { ...node, data: { ...node.data, internal: { ...node.data.internal, ...colors } } }
    }
    const className = misplacedIds.has(node.id) ? "misplaced" : ""
    if ((node.className || "") === className) return node
    hasChanged = true
    return { ...node, className }
  })
  return hasChanged ? newNodes : nodes
}

/**
 * @returns {Promise<{name: String, content: Object}|null>} the selected .json file and its parsed content, null if cancelled
 * @description Opens a file dialog to select a .json file. Rejects if the file is not valid JSON.
 */
const pickJsonFile = () => {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = ".json,application/json"
    input.addEventListener("cancel", () => resolve(null))
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      try {
        resolve({ name: file.name, content: JSON.parse(await file.text()) })
      } catch (error) {
        reject(new Error(`${file.name} is not a valid JSON file`))
      }
    }
    input.click()
  })
}

/**
 * @param {Object} json content of an exported scene file, or of a scene's metadata.json
 * @returns {Object} the scene ({ nodes, edges, viewport }) to load in the learning module
 * @description Throws an error with a message for the user if the file is not a learning scene
 */
const parseSceneFile = (json) => {
  if (json?.format !== undefined && json.format !== SCENE_FILE_FORMAT) {
    throw new Error("This file is not a MEDiml learning scene")
  }
  // A raw metadata.json holds the scene itself, sometimes wrapped in an array
  let scene = json?.format === SCENE_FILE_FORMAT ? json.scene : json
  if (Array.isArray(scene)) scene = scene[0]
  if (!scene || !Array.isArray(scene.nodes) || !Array.isArray(scene.edges)) {
    throw new Error("This file is not a MEDiml learning scene: nodes or edges are missing")
  }
  const unknownNodes = scene.nodes.filter((node) => !isBoxNode(node) && (!node.data?.internal || !staticNodesParams.learningMEDiml[getSetupParamKey(node)]))
  if (unknownNodes.length > 0) {
    const names = [...new Set(unknownNodes.map((node) => node.name || node.type || node.id))].join(", ")
    throw new Error(`This scene contains nodes the learning module does not support (${names}). Extraction scenes can only be imported in the extraction module.`)
  }
  const nodeIds = new Set(scene.nodes.map((node) => node.id))
  if (scene.edges.some((edge) => !nodeIds.has(edge.source) || !nodeIds.has(edge.target))) {
    throw new Error("This scene is corrupted: some connections link to missing nodes")
  }
  scene.viewport = scene.viewport || { x: 0, y: 0, zoom: 1 }
  return scene
}

/**
 * @param {String} id id of the workflow for multiple workflows management
 * @param {Function} changeSidebarType function to change the sidebar type
 * @param {String} workflowType type of the workflow (extraction or features)
 * @returns {JSX.Element} A workflow component as defined in /flow
 *
 * @description
 * Component used to display the workflow of the extraction tab of MEDiml-app.
 */
const FlowCanvas = ({ workflowType, setWorkflowType }) => {
  const [nodes, setNodes, onNodesChange] = useNodesState([]) // nodes array, setNodes is used to update the nodes array, onNodesChange is a callback hook that is executed when the nodes array is changed
  const [edges, setEdges, onEdgesChange] = useEdgesState([]) // edges array, setEdges is used to update the edges array, onEdgesChange is a callback hook that is executed when the edges array is changed
  const [reactFlowInstance, setReactFlowInstance] = useState(null) // reactFlowInstance is used to get the reactFlowInstance object important for the reactFlow library
  const [nodeUpdate, setNodeUpdate] = useState({}) // nodeUpdate is used to update a node internal data
  const { setViewport } = useReactFlow() // setViewport is used to update the viewport of the workflow
  const [treeData, setTreeData] = useState({}) // treeData is used to set the data of the tree menu
  const [isProgressUpdating, setIsProgressUpdating] = useState(false) // progress is used to store the progress of the workflow execution
  const [isRunning, setIsRunning] = useState(false) // true while the experiment's process runs, the run button is then replaced by the stop button
  const [progress, setProgress] = useState({
    now: 0,
    currentLabel: ""
  })
  const [nSplits, setNSplits] = useState([]) // nSplits is used to store the number of splits to be done in the learning experiment
  const [resultsFolder, setResultsFolder] = useState([])   // resultsFolder is used to store the path to the machine learning results
  const [experiments, setExperiments] = useState([]) // experiments is used to store the experiments to be done in the learning experiment
  const { pageId } = useContext(PageInfosContext) // used to get the page infos such as id and config path
  const { setIsResults, isResults, setShowResultsPane, updateFlowResults } = useContext(FlowResultsContext)
  const { canRun, setSceneName } = useContext(FlowInfosContext) // used to get the flow infos
  const { groupNodeId, changeSubFlow, updateNode } = useContext(FlowFunctionsContext)
  const medDataStore = useMEDDataStore() // stable handle - read fresh on demand, not subscribed to
  const { port } = useContext(WorkspaceContext)
  const { setError, setShowError } = useContext(ErrorRequestContext) // used to get the flow infos
  const op = useRef(null);
  const [selectedModalities, setSelectModalities] = useState([])
  const [metadataFileID, setMetadataFileID] = useState(null) // the metadata file in the .medml folder containing the frontend workflow

  // Hook executed upon modification of edges to verify the connections between input and segmentation nodes
  useEffect(() => {
    // Check if there are any connections between an input and segmentation node
    const inputSegmentationConnections = edges.filter((edge) => (nodes.find((node) => node.id === edge.source).data.internal.type === "input" && nodes.find((node) => node.id === edge.target).data.internal.type === "segmentation") || (nodes.find((node) => node.id === edge.source).data.internal.type === "segmentation" && nodes.find((node) => node.id === edge.target).data.internal.type === "inputNode"))

    // Update the segmentation node's data with the ROIs from the input node
    inputSegmentationConnections.forEach((connection) => {
      const inputNodeId = nodes.find((node) => node.id === connection.source).id
      const segmentationNodeId = nodes.find((node) => node.id === connection.target).id

      const inputNode = nodes.find((node) => node.id === inputNodeId)
      const segmentationNode = nodes.find((node) => node.id === segmentationNodeId)

      const inputROIs = inputNode.data.internal.settings.rois
      segmentationNode.data.internal.settings.rois = inputROIs

      // Update the segmentation node
      setNodes((prevNodes) =>
        prevNodes.map((node) => {
          if (node.id === segmentationNodeId) {
            return segmentationNode
          }
          return node
        })
      )
    })

    // Remove ROIs from segmentation nodes that are not connected to an input node
    nodes.forEach((node) => {
      if (node.data.internal.type === "segmentation" && !inputSegmentationConnections.some((connection) => connection.target === node.id)) {
        node.data.internal.settings.rois = {}
        setNodes((prevNodes) =>
          prevNodes.map((n) => {
            if (n.id === node.id) {
              return node
            }
            return n
          })
        )
      }
    })
  }, [edges])

  // Declare node types using useMemo hook to avoid re-creating component types unnecessarily (memoize output)
  const nodeTypes = useMemo(
    () => ({
      Split: Split,
      Cleaning: Cleaning,
      Design: Design,
      Data: Data,
      Normalization: Normalization,
      FeatureReduction: FeatureReduction,
      RadiomicsLearner: RadiomicsLearner,
      Analyze: Analyze,
      boxNode: BoxNode
    }),
    []
  )

  // When config is changed, we update the workflow
  useEffect(() => {
    async function getConfig() {
      // Get Config file
      const globalData = medDataStore.snapshot()
      if (globalData[pageId]?.childrenIDs) {
        let configToLoad = MEDDataObject.getChildIDWithName(globalData, pageId, "metadata.json")
        setMetadataFileID(configToLoad)
        if (configToLoad) {
          let jsonContent = await getCollectionData(configToLoad)
          updateScene(jsonContent[0])
          updateFlowResults(jsonContent[0], pageId)
          toast.success("Config file has been loaded successfully")
        } else {
          console.log("No config file found for this page, base workflow will be used")
        }
      }
      if (globalData[pageId]?.name) {
        setSceneName(globalData[pageId].name.split(".mediml")[0])
      }
    }
    getConfig()
  }, [pageId])

  // Executes setTreeData when there is a change in nodes or edges arrays.
  useEffect(() => {
    setTreeData(createTreeFromNodes())
    checkDuplicateExperiments(nodes)
  }, [nodes, edges])

  // Adds the guiding boxes and the Analyze node to the scene when they are missing (new, cleared or older scenes)
  useEffect(() => {
    const hasDefaults = (nds) => GUIDING_BOXES.every((box) => nds.some((node) => node.id === box.id)) && nds.some((node) => node.type === "Analyze")
    if (hasDefaults(nodes)) return
    setNodes((nds) => {
      if (hasDefaults(nds)) return nds
      const defaultNodes = GUIDING_BOXES.filter((box) => !nds.some((node) => node.id === box.id)).map(createBoxNode)
      if (!nds.some((node) => node.type === "Analyze")) defaultNodes.push(createAnalyzeNode())
      // the boxes are placed first so they are rendered under the nodes
      return [...defaultNodes, ...nds]
    })
  }, [nodes])

  // Checks the placement of the nodes in the guiding boxes upon every scene update (node added, dragged, deleted, scene loaded...)
  useEffect(() => {
    setNodes(applyPlacementErrors)
  }, [nodes])

  // Nodes outside the box of their section, or boxes containing a node of another section, prevent the experiment from running
  const placementErrors = useMemo(() => getPlacementErrors(nodes), [nodes])
  const hasPlacementErrors = placementErrors.invalidBoxIds.size > 0 || placementErrors.misplacedNodes.length > 0

  // Hook executed upon modification of groupNodeId to show the current workflow
  useEffect(() => {
    // If there is a groupNodeId, the workflow is a features workflow
    if (groupNodeId.id != "MAIN") {
      // Set the workflow type to features
      setWorkflowType("features")
      // Hide the nodes that are not in the features group
      hideNodesbut(groupNodeId.id)
    } else {
      // Else the workflow is an learningMEDiml workflow
      setWorkflowType("learningMEDiml")
      // Hide the nodes that are not in the learningMEDiml group
      hideNodesbut(groupNodeId.id)
    }
  }, [groupNodeId])

  // when isResults is changed, we set the progressBar to completed state
  useEffect(() => {
    if (isResults) {
      setProgress({
        now: 100,
        currentLabel: "Done!"
      })
    }
  }, [isResults])

  /**
   * @param {String} activeNodeId id of the group that is active
   *
   * @description
   * This function hides the nodes and edges that are not in the active group
   * each node has a subflowId that is the id of the group it belongs to
   * if the subflowId is not equal to the activeNodeId, then the node is hidden
   */
  const hideNodesbut = (activeNodeId) => {
    setNodes((nodes) =>
      nodes.map((node) => {
        node = {
          ...node
        }
        node.hidden = node.data.internal.subflowId != activeNodeId
        return node
      })
    )

    setEdges((edges) =>
      edges.map((edge) => {
        edge = {
          ...edge
        }
        edge.hidden = nodes.find((node) => node.id === edge.source).data.internal.subflowId != activeNodeId || nodes.find((node) => node.id === edge.target).data.internal.subflowId != activeNodeId
        return edge
      })
    )
  }

  /**
   * @returns {Object} updated tree data
   *
   * @description
   * This function creates the tree data from the nodes array
   * it is used to create the recursive workflow
   */
  const createTreeFromNodes = useCallback(() => {
    // Recursively create tree from nodes
    const createTreeFromNodesRec = (node) => {
      let children = {}
      edges.forEach((edge) => {
        if (edge.source == node.id) {
          let targetNode = JSON.parse(JSON.stringify(nodes.find((node) => node.id === edge.target)))
          if (targetNode.type != "extractionNode") {
            let subIdText = ""
            let subflowId = targetNode.data.internal.subflowId
            if (subflowId != "MAIN") {
              console.log("subflowId", subflowId)
              subIdText = JSON.parse(JSON.stringify(nodes.find((node) => node.id == subflowId))).data.internal.name + "."
            }
            children[targetNode.id] = {
              label: subIdText + targetNode.data.internal.name,
              nodes: createTreeFromNodesRec(targetNode)
            }
          }
        }
      })
      return children
    }

    // Create the tree data
    let treeMenuData = {}
    edges.forEach((edge) => {
      let sourceNode = JSON.parse(JSON.stringify(nodes.find((node) => node.id === edge.source)))

      // If the node is an input node, add its tree to the treeMenuData (input node is always a root of a tree)
      if (sourceNode.data.internal.type === "input") {
        treeMenuData[sourceNode.id] = {
          label: sourceNode.data.internal.name,
          nodes: createTreeFromNodesRec(sourceNode)
        }
      }
    })

    return treeMenuData
  }, [nodes, edges])

  /**
   * @param {Object} newNode base node object
   * @param {String} associatedNode id of the parent node if the node is a sub-group node
   * @returns {Object} updated node object
   *
   * @description
   * Function passed to workflowBase to add the specific properties of a
   * node in the workflow for extraction or features
   */
  const addSpecificToNode = (newNode, associatedNode) => {
    newNode.id = `${newNode.id}${associatedNode ? `.${associatedNode}` : ""}`

    // Add defaut parameters of node to possibleSettings
    let type = newNode.data.internal.type.toLowerCase().replaceAll(" ", "_")

    let setupParams = deepCopy(Object.values(staticNodesParams[workflowType]).find(
      (element) => element.type?.toLowerCase().replaceAll(" ", "_") === type.toLowerCase()
    ))

    if (!setupParams) {
      // try again using title
      setupParams = Object.values(nodesParams[workflowType]).find(
        (element) => element.title?.toLowerCase().replaceAll(" ", "_") === type.toLowerCase()
      )
    }

    // Add default parameters to node data
    newNode.data.setupParam = setupParams

    // Initialize settings in node data to put the parameters selected by the user
    let featuresNodeDefaultSettings = { features: ["extract_all"] }
    console.log("newNode", newNode)
    newNode.data.internal.settings = newNode.type === "featuresNode" ? featuresNodeDefaultSettings : newNode.data.setupParam.possibleSettings.defaultSettings

    newNode.data.internal.subflowId = !associatedNode ? groupNodeId.id : associatedNode

    // Used to enable the view button of a node (if it exists)
    newNode.data.internal.enableView = false

    // Add warning to node
    newNode.data.internal.hasWarning = { state: false }

    // Add dictionnary to put results in node data if the node is an extractionNode
    if (newNode.type === "extractionNode") {
      newNode.data.internal.results = {}
    }

    return newNode
  }

  /**
   * @returns {Object} a new Analyze node, placed right of the Training box
   *
   * @description
   * The Analyze node is the analysis step of every experiment, so it is always on the scene
   */
  const createAnalyzeNode = () => {
    const { title, img } = staticNodesParams.learningMEDiml.analyze
    const analyzeNode = {
      id: `node_${uuid.v4()}`,
      type: "Analyze",
      name: title,
      position: { ...ANALYZE_NODE_POSITION },
      data: {
        internal: {
          name: title,
          img: img,
          type: title.toLowerCase(),
          results: { checked: false, contextChecked: false },
          hasRun: false
        },
        tooltipBy: "node"
      }
    }
    return addSpecificToNode(analyzeNode)
  }

  // Check if there are duplicate model nodes and show a warning if there are
  const checkDuplicateExperiments = (nodes) => {
    const expNodes = nodes.filter((node) => node.type === "Design")
    const duplicateExperiments = expNodes.filter(
      (node, index) => expNodes.findIndex(
        (n) => n.data.internal.settings.expName === node.data.internal.settings.expName) !== index
    )
    if (duplicateExperiments.length > 0) {
      const nonDuplicateNodes = nodes.filter((node) => !duplicateExperiments.includes(node))
      duplicateExperiments.forEach((node) => {
        if (node.data.internal.hasWarning && !node.data.internal.hasWarning.state) {
          node.data.internal.hasWarning = { state: true, tooltip: <p>Duplicate experiment found, please change the experiment name.</p> }
        }
      })
      nonDuplicateNodes.length > 0 && nonDuplicateNodes.forEach((node) => {
        if (node.data.internal.hasWarning && node.data.internal.hasWarning.state && node.data.internal.hasWarning.tooltip.props.children.startsWith("This node shares the same ID")) {
          node.data.internal.hasWarning = { state: false }
          setNodes((nds) =>
            nds.map((n) => {
              if (n.id === node.id) {
                n.data.internal = node.data.internal
              }
              return n
            })
          )
        }
      })
    } else {
      // Remove warnings if no duplicates are found
      nodes.forEach((node) => {
        if (node.data.internal.hasWarning && 
            node.data.internal.hasWarning.state && 
            node.data.internal.hasWarning.tooltip && 
            node.data.internal.hasWarning.tooltip.props && 
            node.data.internal.hasWarning.tooltip.props.children && 
            node.data.internal.hasWarning.tooltip.props.children.startsWith("Duplicate experiment")
        ) {
          node.data.internal.hasWarning = { state: false }
          setNodes((nds) =>
            nds.map((n) => {
              if (n.id === node.id) {
                n.data.internal = node.data.internal
              }
              return n
            })
          )
        }
      })
    }
  }

  const duplicateNode = (id) => {
    const nodeToDuplicate = nodes.find((node) => node.id === id)
    if (!nodeToDuplicate) return

    const newNode = {
      ...deepCopy(nodeToDuplicate),
      id: `node_${uuid.v4()}`,
      position: {
        x: nodeToDuplicate.position.x + 40,
        y: nodeToDuplicate.position.y + 100
      },
      selected: false
    }

    setNodes((nds) => [...nds, newNode])
  }

  /**
   * @param {Object} id id of the node to delete
   *
   * @description
   * This function is called when the user clicks on the delete button of a node
   * it deletes the node and its edges. If the node is a group node, it deletes
   * all the nodes inside the group node
   */
  const deleteNode = useCallback(
    (id) => {
      console.log("Deleting node ", id)
      if (nodes.find((node) => node.id === id)?.type === "Analyze") {
        toast.warn("The Analyze node cannot be deleted, it is the analysis step of the experiment")
        return
      }

      setNodes((nds) =>
        nds.reduce((filteredNodes, n) => {
          if (n.id !== id) {
            filteredNodes.push(n)
          }

          if (n.type == "extractionNode") {
            let childrenNodes = nds.filter((node) => node.data.internal.subflowId == id)
            childrenNodes.forEach((node) => {
              deleteNode(node.id)
            })
          }

          return filteredNodes
        }, [])
      )
      setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id))
    },
    [nodes]
  )

  /**
   * @returns {Object} modified flow instance, if a reactFlowInstance exists
   *
   * @description
   * Temporary fix used to simulate the call to the backend that is not yet refactored
   * Will be removed when the backed is finished
   * TODO : Did not do the special case for extraction node!
   */
  const transformFlowInstance = useCallback(() => {
    // Initialize the new dictionnary for the modified flow
    let modifiedFlow = {
      drawflow: {
        Home: {
          data: {}
        }
      }
    }

    // If the reactFlowInstance exists
    if (reactFlowInstance) {
      let flow = JSON.parse(JSON.stringify(reactFlowInstance.toObject()))
      console.log("The current React Flow instance is : ")
      console.log(flow)

      // The guiding boxes are only visual, they are not sent to the backend
      flow.nodes.filter((node) => !isBoxNode(node)).forEach((node) => {
        const nodeID = node.id

        // If the node is a features node
        if (node.type === "featuresNode") {
          // If the node is a featuresNode, it has a subflowId and its module name is extraction-subFlowId
          let moduleName = "extraction-" + node.data.internal.subflowId
          // If the subFlowId structure is not already created, create it
          if (!(moduleName in modifiedFlow.drawflow)) {
            modifiedFlow.drawflow[moduleName] = {
              data: {}
            }
          }

          // Add the node data to the subFlowId structure
          modifiedFlow.drawflow[moduleName].data[nodeID] = {
            id: nodeID,
            name: node.data.setupParam.possibleSettings.defaultSettings.MEDimlName,
            data: node.data.internal.settings,
            class: node.className,
            inputs: {},
            outputs: {}
          }
        } else {
          modifiedFlow.drawflow.Home.data[nodeID] = {
            id: nodeID,
            name: node.data.internal.type.replaceAll(/ |-/g, "_"),
            data: node.data.internal.settings ? node.data.internal.settings : {},
            class: node.className,
            inputs: {},
            outputs: {}
          }
        }
      })

      // Note : only the nodes in home module can be connected, therefore it is not necessary to check
      // if the edges to be in the structure other than Home in the dictionnary
      flow.edges.forEach((edge) => {
        const sourceNode = flow.nodes.find((node) => node.id === edge.source)
        const targetNode = flow.nodes.find((node) => node.id === edge.target)

        const sourceNodeID = sourceNode.id
        const targetNodeID = targetNode.id

        const outputKey = "output_1"
        const inputKey = "input_1"

        if (!modifiedFlow.drawflow.Home.data[sourceNodeID].outputs[outputKey]) {
          modifiedFlow.drawflow.Home.data[sourceNodeID].outputs[outputKey] = {
            connections: [{ node: targetNodeID, input: inputKey }]
          }
        } else {
          modifiedFlow.drawflow.Home.data[sourceNodeID].outputs[outputKey].connections.push({ node: targetNodeID, input: inputKey })
        }

        if (!modifiedFlow.drawflow.Home.data[targetNodeID].inputs[inputKey]) {
          modifiedFlow.drawflow.Home.data[targetNodeID].inputs[inputKey] = {
            connections: [{ node: sourceNodeID, output: outputKey }]
          }
        } else {
          modifiedFlow.drawflow.Home.data[targetNodeID].inputs[inputKey].connections.push({ node: sourceNodeID, output: outputKey })
        }
      })

      // Return the modified flow instance that can be sent to the backend
      return modifiedFlow
    }

    return null
  }, [reactFlowInstance])

  /**
   * @param {Object} oldNodeData data of the node before the backend call
   * @param {Object} response response from the backend
   * @returns {Object} new node data
   *
   * @description
   * Handles merge between the already existing data of an extraction node and the response dictionnary from the backend
   * TODO : Should not have to be used after refactoring of backend
   */
  const handleExtractionResults = (oldNodeData, response) => {
    // Get the results that were in the node
    let oldResults = oldNodeData
    let newResults = oldResults
    if (Object.keys(oldResults).length === 0) {
      // If there is no results yet in this node (first run), create a new dictionnary
      for (let file in response) {
        newResults[file] = { RUN_1: {} }
        let pipelineNumber = 1
        for (let pip in response[file]) {
          let newPipelineName = "pipeline " + pipelineNumber
          newResults[file]["RUN_1"][newPipelineName] = response[file][pip]
          newResults[file]["RUN_1"][newPipelineName]["settings"]["fullPipelineName"] = { pip }
          pipelineNumber++
        }
      }
    } else {
      for (let file in response) {
        // Check if the file is alreay in the results
        if (file in oldResults) {
          // Add the new results to the dictionnary
          let runNumber = Object.keys(oldResults[file]).length + 1
          newResults[file]["RUN_" + runNumber] = {}
          let pipelineNumber = 1
          for (let pip in response[file]) {
            let newPipelineName = "pipeline " + pipelineNumber
            newResults[file]["RUN_" + runNumber][newPipelineName] = response[file][pip]
            newResults[file]["RUN_" + runNumber][newPipelineName]["settings"]["fullPipelineName"] = { pip }
            pipelineNumber++
          }
        } else {
          // Create a new dictionnary for the file
          newResults[file] = { RUN_1: {} }
          let pipelineNumber = 1
          for (let pip in response[file]) {
            let newPipelineName = "pipeline " + pipelineNumber
            newResults[file]["RUN_1"][newPipelineName] = response[file][pip]
            newResults[file]["RUN_1"][newPipelineName]["settings"]["fullPipelineName"] = { pip }
            pipelineNumber++
          }
        }
      }
    }
    return newResults
  }

  /**
   * @param {String} id id of the node to execute
   *
   * @description
   * This function is called when the user clicks on the run button of a node
   * It executes the pipelines finishing with this node
   */
  const runNode = useCallback(
    (id) => {
      if (id) {
        toast.warning("Running a single node is not possible")
      }
    },
    [nodes, edges, reactFlowInstance]
  )

  const fs = require('fs');

  /**
   * Count the number of .npy files in a folder.
   * @param {string} folderPath - The path of the folder to search for .npy files.
   * @returns {number} - The number of .npy files found.
   */
  function countLearningFiles(folderPath) {
    try {
      let resultFiles = 0;
      const folders = fs.readdirSync(folderPath);
      for (const folder of folders) {
        let files = [];
        try {
          files = fs.readdirSync(folderPath + "/" + folder);
        }
        catch (error) {
          continue;
        }
        console.log("files", files);
        // check if folder is empty
        if (files.length !== 0) {
          let includesFDA = false;
          let includesPickle = false;
          for (const file of files){
            if (file.includes('fda_logging_dict.json')) {
              includesFDA = true;
              resultFiles += 0.5;
            }
            if (file.includes('.pickle')) {
              resultFiles += 0.25;
              includesPickle = true;
            }
          }
          for (const file of files){
            if (file.includes('run_results.json')) {
              if (includesFDA){
                resultFiles -= 0.5;
              }
              if (includesPickle) {
                resultFiles -= 0.25;
              }
              resultFiles++;
            } 
          }
      }
    }
    return resultFiles;
    } catch (error) {
      console.warn('Error counting split folders:', error);
      return 0;
    }
  }

  /**
   * Count the number of .npy files in a folder.
   * @param {string} folderPath - The path of the folder to search for .npy files.
   * @returns {number} - The number of .npy files found.
   */
  function isFolderExists(folderPath) {
    try {
      let resultFiles = 0;
      const folders = fs.readdirSync(folderPath);
      console.log("isFolderExists found files", folders);
      return true;
    } catch (error) {
      console.warn('isFolderExists Error counting split folders:', error);
      return false;
    }
  }

  /**
   * @description functions thats sums array
   */
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);

  // Function to fetch and update data (your front-end function)
  const fetchProgress = () => {
    let resultsFolderTemp = resultsFolder;
    let experimentsTemp = experiments;
    let nSplitsTemp = nSplits;
    let newProgress = 0;
    let indexExp = 0;
    let processedFolder = Array(resultsFolderTemp.length).fill(0);
    for (const folder of resultsFolderTemp) {
      // Find first folder processed
      if (isFolderExists(folder)){
        // Call your front-end function to fetch data
        var resultsFiles = countLearningFiles(resultsFolderTemp[indexExp]);

        // Calculate the progress
        newProgress = Math.round((resultsFiles / nSplitsTemp[indexExp]) * 100);

        // Update the component's state with the new data
        setProgress({
          now: newProgress,
          currentLabel: "Split N°" + parseInt(resultsFiles+1) + " | Experiment: " + experimentsTemp[indexExp]
        });

        // If the progress is 100%, stop updating
        if (newProgress === 100) {
          // Check if all experiments are done
          if (sum(processedFolder) === resultsFolderTemp.length){
            setIsProgressUpdating(false)
            setProgress({
              now: 100,
              currentLabel: "Done!"
            })
          } else {
            // Mark current experiment as done
            processedFolder[indexExp] = 1;
            // Delete current experiment from the list after it is done
            resultsFolderTemp.splice(indexExp, 1);
            experimentsTemp.splice(indexExp, 1);
            nSplitsTemp.splice(indexExp, 1);
          }
        }
        break;
      }
      indexExp++;
    }
  }

  /*useEffect(() => {
    if (isProgressUpdating) {
      // Call fetchData immediately when the component mounts
      fetchProgress();

      // Set up an interval to refresh the data every second (1000 milliseconds)
      const intervalId = setInterval(() => {
        fetchProgress();
      }, 1000);

      // Clean up the interval when the component unmounts
      return () => {
        clearInterval(intervalId);
      };
    } 
  }, [isProgressUpdating]); // The empty dependency array ensures this effect runs only once when the component mounts*/

  /**
   * @param {Object} finalProgress progress displayed once the run is over
   *
   * @description
   * Returns the scene to its normal state once a run is over (finished, failed or stopped):
   * stops the progress bar, makes the edges dull and unfreezes the nodes
   */
  const resetRunState = (finalProgress) => {
    setIsRunning(false)
    setIsProgressUpdating(false)
    setProgress(finalProgress)
    // Make all edges dull
    setEdges((prevEdges) =>
      prevEdges.map((edge) => ({
        ...edge,
        animated: false,
        selectable: true
      }))
    )
    // Unfreeze all nodes, the guiding boxes stay in place
    setNodes((prevNodes) =>
      prevNodes.map((node) => ({
        ...node,
        draggable: !isBoxNode(node),
        selectable: true,
        connectable: true
      }))
    )
  }

  /**
   * @description
   * Runs all the pipelines in the workflow
   */
  const onRun = useCallback(() => {
    // Check if all nodes are in place
    const { invalidBoxIds, misplacedNodes } = getPlacementErrors(nodes)
    if (misplacedNodes.length > 0) {
      const { node, box } = misplacedNodes[0]
      toast.error(`Node "${node.data.internal.name}" is misplaced. Please place it inside the "${box.name}" box.`)
      return
    }
    if (invalidBoxIds.size > 0) {
      const boxNames = nodes.filter((node) => invalidBoxIds.has(node.id)).map((node) => `"${node.name}"`).join(", ")
      toast.error(`The ${boxNames} box contains a node that does not belong to it. Please move it to its designated box.`)
      return
    }

    let experimentsTemp = []
    let resultsFolders = []
    let nSplitsTemp = []

    // Transform the flow instance to a dictionnary compatible with the backend
    let newFlow = transformFlowInstance()
    console.log("Flow dictionnary sent to back end is : ", newFlow)

    // Fill data needed to track progress using newFlow
    let folderNames = []
    for (const [key, value] of Object.entries(newFlow.drawflow.Home.data)) {
      let nodeData = value.data
      let nodeName = value.name
      if (nodeName === "split") {
        let methodDesing = nodeData.active_method[0]
        nSplitsTemp.push(nodeData[methodDesing].nSplits || nodeData[methodDesing].nFolds);
        //setNSplits(nodeData[methodDesing].nSplits || nodeData[methodDesing].nFolds);
      }
      if (nodeName === "design") {
        if (!experimentsTemp.includes(nodeData.expName)){
          experimentsTemp.push(nodeData.expName)
        }
        folderNames.push("learn__" + nodeData.expName)
        //setNSplits(nodeData[methodDesing].nSplits || nodeData[methodDesing].nFolds);
      }
    }
    for (const [key, value] of Object.entries(newFlow.drawflow.Home.data)) {
      let nodeData = value.data
      let nodeName = value.name
      let pathSave = ""
      if (nodeName === "split") {
        // loop over folderNames
        for (const folder of folderNames) {
          if (folder !== "") {
            let method = nodeData.method
            pathSave = nodeData.path_save_experiments + "/" + nodeData.outcome_name.toUpperCase()
            if (nodeData.path_save_experiments !== "" && nodeData.outcome_name) {
              if (fs.existsSync(pathSave)) {
                // If path already exists, check if there is already a split folder
                let allFolders = fs.readdirSync(pathSave)
                let nExist = 0
                let splitExist = false
                
                allFolders.map((folder, index) => {
                  if (folder.includes('holdOut__' + method + '__')){
                    nExist = nExist + 1
                    splitExist = true
                  }
                })
                if (!splitExist){
                  if (!resultsFolders.includes(pathSave + '/holdOut__' + method + '__001/' + folder)){
                    resultsFolders.push(pathSave + '/holdOut__' + method + '__001/' + folder)
                  }
                } else {
                  if (!resultsFolders.includes(pathSave + '/holdOut__' + method + '__' + String(nExist+1).padStart(3, '0') + "/" + folder)){
                    resultsFolders.push(pathSave + '/holdOut__' + method + '__' + String(nExist+1).padStart(3, '0') + "/" + folder)
                  }
                }
              } else {
                if (!resultsFolders.includes(pathSave + '/holdOut__' + method + '__001/' + folder)){
                  resultsFolders.push(pathSave + '/holdOut__' + method + '__001/' + folder)
                }
              }
            }
          }
        }
      }
    }
    setExperiments(experimentsTemp)
    setResultsFolder(resultsFolders)
    setNSplits(nSplitsTemp)

    // Start progress bar
    setProgress({now: 0, currentLabel: progress.currentLabel})
    setIsProgressUpdating(true)
    setShowResultsPane(false)

    // Make all edges animated
    setEdges((prevEdges) =>
      prevEdges.map((edge) => ({
        ...edge,
        animated: true,
        selectable: false
      }))
    )

    // Freeze all nodes to avoid user interaction during the execution of the workflow
    setNodes((prevNodes) =>
      prevNodes.map((node) => ({
        ...node,
        draggable: false,
        selectable: false,
        connectable: false
      }))
    )

    setIsRunning(true)
    requestBackend(
      port,
      "/learning_MEDiml/run_all/" + pageId,
      newFlow,
      (response) => {
        console.log("received results:", response)
        // The experiment was stopped by the user (see onStop): the previous results are kept
        if (response.cancelled) {
          resetRunState({ now: 0, currentLabel: "" })
          toast.info("Experiment stopped")
          return
        }
        if (response.warning){
          toast.warn(response.warning)
        }
        if (!response.error) {
          console.log("Success response", response)
          toast.success("Experiment executed successfully")
          setShowError(false)
          //updateFlowResults(response)
          resetRunState({ now: 100, currentLabel: "Done!" })
          setIsResults(true)
          setNodes((prevNodes) =>
            prevNodes.map((node) => {
              // If the type of the node is extractionNode, update the results according
              // to the response from the backend
              if (node.type === "Analyze") {
                // Get the results that were in the node
                //let oldResults = node.data.internal.results
                //let newResults = handleExtractionResults(oldResults, response)

                return {
                  ...node,
                  data: {
                    ...node.data,
                    internal: {
                      ...node.data.internal,
                      results: response // Update the results data with the response
                    }
                  }
                }
              }

              // Enable the view button of the node
              node.data.internal.enableView = true
              updateNode({
                id: node.id,
                updatedData: node.data.internal
              })

              return node
            })
          )
        } else {
          resetRunState({ now: 0, currentLabel: "" })
          if (typeof response.error === "string") {
            toast.error(response.error)
            console.log("error", response.error)
            setError({
              "message": response.error
            })
          } else if (Object.keys(response.error).includes("message")) {
          // check if error has message or not
            console.error("error", response.error.message)
            toast.error(response.error.message)
            setError(response.error)
          } else if (Object.keys(response.error).includes("toast")) {
            // check if error has message or not
            console.error("error", response.error.toast)
            toast.error(response.error.toast)
            setError(response.error.toast)
          }
          setShowError(true)
        }
      },
      (error) => {
        resetRunState({ now: 0, currentLabel: "" })
        toast.error("Error detected while running the experiment", error)
        console.log("error detected", error)
        setError(error)
      }
    )
  }, [nodes, edges, reactFlowInstance])

  /**
   * @description
   * Stops the running experiment (its Python process and the processes it started). The run request
   * is then answered as cancelled, which returns the scene to its normal state (see onRun)
   */
  const onStop = () => {
    if (!confirm("Stop the experiment?\nThe results of the unfinished splits will be lost.")) return
    requestBackend(
      port,
      "/stop/" + pageId,
      {},
      (response) => {
        if (!response.stopped) {
          toast.info("The experiment is not running anymore")
        }
      },
      (error) => {
        toast.error("Error detected while stopping the experiment", error)
        console.error("Error detected while stopping the experiment", error)
      }
    )
  }

  /**
   * @description
   * Clear the canvas if the user confirms
   */
  const onClear = useCallback(() => {
    console.log("reactFlowInstance.toObject():", reactFlowInstance.toObject())
    if (reactFlowInstance && nodes.length > 0) {
      let confirmation = confirm("Are you sure you want to clear the canvas?\nEvery data will be lost.")
      if (confirmation) {
        setNodes([])
        setEdges([])
        toast.success("Canvas has been cleared successfully")
      }
    } else {
      toast.warn("No workflow to clear")
    }
  }, [reactFlowInstance, nodes])

  const onClesar = useCallback(() => {
      // Check if the workflow exists and there are nodes in the workflow
      if (reactFlowInstance && nodes.length > 0) {
        let confirmation = confirm("Are you sure you want to clear the canvas?\nEvery data will be lost.")
        if (confirmation) {
          setNodes([])
          setEdges([])
        }
      } else {
        toast.warn("No workflow to clear")
      }
    }, [reactFlowInstance, nodes])

  /**
   * @description
   * Save the workflow as a json file
   */
  const onSave = useCallback(async () => {
    if (reactFlowInstance && metadataFileID) {
      const flow = deepCopy(reactFlowInstance.toObject())
      flow.nodes.forEach((node) => {
        // Set enableView to false because only the scene is saved
        // and importing it back would not reload the volumes that
        // were loaded in the viewer
        node.data.enableView = false
      })
      console.log("flow", flow)
      let success = await overwriteMEDDataObjectContent(metadataFileID, [flow])
      if (success) {
        toast.success("Scene has been saved successfully")
      } else {
        toast.error("Error while saving scene")
      }
    }
  }, [reactFlowInstance, nodes])

  /**
   * @description
   * Load a workflow from a json file
   */
  const onLoad = useCallback(() => {
    // Ask confirmation from the user if the canvas is not empty,
    // since the workflow will be replaced
    let confirmation = true
    if (nodes.length > 0) {
      confirmation = confirm("Are you sure you want to import a new experiment?\nEvery data will be lost.")
    }
    if (confirmation) {
      // If the user confirms, load the json file
      const restoreFlow = async () => {
        try {
          // Ask user for the json file to open
          const flow = await loadJsonSync() // wait for the json file to be loaded (see /utilities/fileManagementUtils.js)
          console.log("loaded flow", flow)

          // TODO : should have conditions regarding json file used for import!
          updateScene(flow)
        } catch (error) {
          toast.warn("Error loading file : ", error)
        }
      }

      // Call the async function
      restoreFlow()
    }
  }, [setNodes, setViewport, nodes])

  /**
   * @description
   * Load a workflow from a json file
   */
  const onLoadDeafult = useCallback(() => {
    // Ask confirmation from the user if the canvas is not empty,
    // since the workflow will be replaced
    let confirmation = true
    if (nodes.length > 0) {
      confirmation = confirm("Are you sure you want to import the default experiment?\nEvery data will be lost.")
    }
    if (confirmation) {
      // If the user confirms, load the json file
      const restoreFlow = async () => {
        try {
          // Copied, so the edits of the scene do not change the default workflow loaded the next time
          const flow = deepCopy(require("../../public/setupVariables/possibleSettings/learningMEDiml/learningMEDimlDefaultWorkflow.json"))
          console.log("loaded flow", flow)

          updateScene(flow)
        } catch (error) {
          toast.warn("Error loading file : ", error)
        }
      }

      // Call the async function
      restoreFlow()
    }
  }, [setNodes, setViewport, nodes])

  /**
   *
   * @param {Object} newScene new scene to update the workflow
   *
   * This function updates the workflow with the new scene
   */
  const updateScene = (newScene) => {
    if (newScene) {
      // For each nodes in the json file, add the specific parameters
      Object.values(newScene.nodes).forEach((node) => {
        // the line below is important because functions are not serializable
        restoreSetupParam(node)
        updateHasWarning(node.data)
      })
      // Empties the canvas first, so the node components are created again for the new scene: a node keeping
      // the id of a node of the previous scene would otherwise keep the state of its component (e.g. selected
      // folders) and skip its initialization, displaying the previous settings while saving the new ones.
      // The edges are removed with the nodes: the effects run in between, and fail on edges without their nodes
      flushSync(() => {
        setNodes([])
        setEdges([])
      })
      const { x = 0, y = 0, zoom = 1 } = newScene.viewport || {}
      setNodes(newScene.nodes || [])
      setEdges(newScene.edges || [])
      setViewport({ x, y, zoom })
    }
  }

  /**
   * @description
   * Export the settings of the workflow as a json file for batch extraction
  */
 const onExport = useCallback(() => {
  if (reactFlowInstance && nodes.length > 0) {
    const flow = JSON.parse(JSON.stringify(reactFlowInstance.toObject()))
    flow.nodes.forEach((node) => {
      node.data.setupParam = null
      // Set enableView to false because only the scene is saved
      // and importing it back would not reload the volumes that
      // were loaded in the viewer
      node.data.enableView = false
    })
    console.log("flow", flow)
    processBatchSettings(flow, selectedModalities, "extraction_settings.json")
    //downloadFile(flow, "experiment.json")
  } else {
    // Warn the user if there is no workflow to save
    toast.warn("No workflow to export!")
  }}, [reactFlowInstance, nodes])

  /**
   * @description
   * Export the scene as a .json file that other MEDiml users can import
   */
  const onExportScene = useCallback(() => {
    if (!reactFlowInstance || nodes.length === 0) {
      toast.warn("No scene to export!")
      return
    }
    const flow = deepCopy(reactFlowInstance.toObject())
    flow.nodes.forEach((node) => {
      // setupParam is restored from nodesParams on import
      node.data.setupParam = null
      node.data.enableView = false
      // The results point to files on this computer, they are not shared
      delete node.data.internal?.results
      // Interaction flags set while the experiment runs (see onRun), the guiding boxes are never draggable
      if (!isBoxNode(node)) delete node.draggable
      delete node.selectable
      delete node.connectable
      delete node.selected
    })
    flow.edges.forEach((edge) => {
      delete edge.animated
      delete edge.selectable
      delete edge.selected
    })
    const sceneName = medDataStore.snapshot()[pageId]?.name?.split(".mediml")[0] || "scene"
    downloadFile(
      { format: SCENE_FILE_FORMAT, version: SCENE_FILE_VERSION, sceneName, exportedAt: new Date().toISOString(), scene: flow },
      `${sceneName}.mediml.json`
    )
  }, [reactFlowInstance, nodes, pageId])

  /**
   * @description
   * Replace the scene with one imported from a .json file exported by another MEDiml user
   */
  const onImportScene = useCallback(async () => {
    let file
    try {
      file = await pickJsonFile()
    } catch (error) {
      toast.error(error.message)
      return
    }
    if (!file) return

    let scene
    try {
      scene = parseSceneFile(file.content)
    } catch (error) {
      toast.error(error.message)
      return
    }
    const loadScene = () => {
      updateScene(scene)
      // Imported scenes come without results
      setIsResults(false)
      setShowResultsPane(false)
      toast.success(`Scene imported from ${file.name}. Save the scene to keep it.`)
    }
    if (nodes.length === 0) {
      loadScene()
      return
    }
    // In-page dialog rather than the native confirm(): on Windows, a native confirm() opened right after
    // the file dialog closes leaves the page without keyboard focus, so no input accepts typing anymore
    confirmDialog({
      message: `Importing ${file.name} will replace the current scene. Unsaved changes will be lost.`,
      header: "Import Scene",
      icon: "pi pi-exclamation-triangle",
      acceptLabel: "Import",
      rejectLabel: "Cancel",
      accept: loadScene
    })
  }, [nodes])

  /**
   * @description
   * Set the subflow id to null to go back to the main workflow
   */
  const onBack = useCallback(() => {
    changeSubFlow("MAIN")
  }, [])

  // TODO : take out of mandatory in flow/workflowBase.js
  const onNodeDrag = useCallback(
    (event, node) => {
      // TODO
    },
    [nodes]
  )
  /**
   * @param {object} params
   * @param {string} params.source
   * @param {string} params.target
   * @param {string} params.sourceHandle
   * @param {string} params.targetHandle
   *
   * @description
   * This function is called when the user connects two nodes
   * It verifies if a connection is valid for the current workflow
   */
  const isGoodConnection = (connection) => {
    // Getting the source and target nodes
    let sourceNode = nodes.find((node) => node.id == connection.source)
    let targetNode = nodes.find((node) => node.id == connection.target)
    let sourceNodeType = sourceNode.data.internal.type
    let targetNodeType = targetNode.data.internal.type

    console.log("sourceNodeType", sourceNodeType)
    console.log("targetNodeType", targetNodeType)

    // If the connection is between an input and a segmentation node
    if ((sourceNodeType == "input" && targetNodeType == "segmentation") || (sourceNodeType == "segmentation" && targetNodeType == "input")) {
      // If the segmentation node already has an input, a connection to a new input is not allowed
      if (edges.find((edge) => edge.target == targetNode.id)) {
        return false
      }
    }

    return true
  }

  return (
    <>
      <WorkflowBase
        // mandatory props
        mandatoryProps={{
          reactFlowInstance: reactFlowInstance,
          setReactFlowInstance: setReactFlowInstance,
          addSpecificToNode: addSpecificToNode,
          duplicateNode: duplicateNode,
          nodeTypes: nodeTypes,
          nodes: nodes,
          setNodes: setNodes,
          onNodesChange: onNodesChange,
          edges: edges,
          setEdges: setEdges,
          onEdgesChange: onEdgesChange,
          onNodeDrag: onNodeDrag,
          runNode: runNode,
          nodeUpdate: nodeUpdate,
          setNodeUpdate: setNodeUpdate
        }}
        // optional props
        onDeleteNode={deleteNode}
        isGoodConnection={isGoodConnection}
        // represents the visual of the workflow

        uiTopRight={
          <>
            {workflowType == "learningMEDiml" ? (
              <>
                <BtnDiv
                  buttonsList={[
                    isRunning ? { type: "stop", onClick: onStop } : { type: "run", onClick: onRun, disabled: !canRun || hasPlacementErrors },
                    { type: "clear", onClick: onClear },
                    { type: "save", onClick: onSave },
                    { type: "exportScene", onClick: onExportScene },
                    { type: "importScene", onClick: onImportScene, disabled: isRunning },
                  ]}
                  op={op}
                />
              </>
            ) : (
              <BtnDiv buttonsList={[{ type: "back", onClick: onBack }]} />
            )}
          </>
        }
        ui={
          <>
            {/* bottom center - progress bar */}
            <div className="panel-bottom-center">{isProgressUpdating && <ProgressBarRequests progressBarProps={{ animated: true, variant: "success" }} isUpdating={isProgressUpdating} setIsUpdating={setIsProgressUpdating} progress={progress} setProgress={setProgress} requestTopic={"learning_MEDiml/progress/" + pageId} />}</div>
          </>
        }
      />
    </>
  )
}

export default FlowCanvas
