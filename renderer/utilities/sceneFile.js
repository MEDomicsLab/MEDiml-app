import { downloadFile } from "./fileManagementUtils"

// Identifies the .json files exported by the learning and extraction modules, to be shared between MEDiml users
const getSceneFormat = (moduleName) => `mediml-${moduleName}-scene`
const SCENE_FILE_VERSION = 1

/**
 * @param {Object} flow scene to export
 * @param {String} sceneName name of the scene
 * @param {String} moduleName module of the scene ("learning" or "extraction")
 * @description Downloads the scene as a .json file that parseSceneFile can read
 */
export const downloadSceneFile = (flow, sceneName, moduleName) => {
  downloadFile(
    { format: getSceneFormat(moduleName), version: SCENE_FILE_VERSION, sceneName, exportedAt: new Date().toISOString(), scene: flow },
    `${sceneName}.${moduleName === "learning" ? "mediml" : "medext"}.json`
  )
}

/**
 * @returns {Promise<{name: String, content: Object}|null>} the selected .json file and its parsed content, null if cancelled
 * @description Opens a file dialog to select a .json file. Rejects if the file is not valid JSON.
 */
export const pickJsonFile = () => {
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
 * @param {String} moduleName module importing the scene ("learning" or "extraction")
 * @param {Function} isSupportedNode returns whether a node of the scene exists in the module
 * @returns {Object} the scene ({ nodes, edges, viewport }) to load in the module
 * @description Throws an error with a message for the user if the file is not a scene of the module
 */
export const parseSceneFile = (json, moduleName, isSupportedNode) => {
  const format = getSceneFormat(moduleName)
  if (json?.format !== undefined && json.format !== format) {
    throw new Error(`This file is not a MEDiml ${moduleName} scene`)
  }
  // A raw metadata.json holds the scene itself, sometimes wrapped in an array
  let scene = json?.format === format ? json.scene : json
  if (Array.isArray(scene)) scene = scene[0]
  if (!scene || !Array.isArray(scene.nodes) || !Array.isArray(scene.edges)) {
    throw new Error(`This file is not a MEDiml ${moduleName} scene: nodes or edges are missing`)
  }
  const unknownNodes = scene.nodes.filter((node) => !isSupportedNode(node) || !node.data?.internal)
  if (unknownNodes.length > 0) {
    const names = [...new Set(unknownNodes.map((node) => node.name || node.type || node.id))].join(", ")
    const otherModule = moduleName === "learning" ? "extraction" : "learning"
    throw new Error(`This scene contains nodes the ${moduleName} module does not support (${names}). Scenes of the ${otherModule} module can only be imported there.`)
  }
  const nodeIds = new Set(scene.nodes.map((node) => node.id))
  if (scene.edges.some((edge) => !nodeIds.has(edge.source) || !nodeIds.has(edge.target))) {
    throw new Error("This scene is corrupted: some connections link to missing nodes")
  }
  scene.viewport = scene.viewport || { x: 0, y: 0, zoom: 1 }
  return scene
}
