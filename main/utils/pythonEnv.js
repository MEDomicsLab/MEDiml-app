import { app, dialog } from "electron"
const fs = require("fs")
const os = require("os")
var path = require("path")
const util = require("util")
const { execSync, execFile, execFileSync, spawn } = require("child_process")
const exec = util.promisify(require("child_process").exec)
const execFilePromise = util.promisify(execFile)

// Output buffer of the installation commands (pip, tar, curl), large enough for their verbose output
const INSTALLATION_MAX_BUFFER = 100 * 1024 * 1024

export function getPythonEnvironment(medCondaEnv = "med_conda_env") {
  // Returns the python environment
  let pythonEnvironment = process.env.MED_ENV

  // Retrieve the path to the conda environment from the settings file
  let userDataPath = app.getPath("userData")
  let settingsFilePath = path.join(userDataPath, "settings.json")
  let settingsFound = fs.existsSync(settingsFilePath)
  let settings = {}
  if (settingsFound) {
    // Assigned to the settings above (not a new variable), so all the settings are kept when the conda path is saved below
    settings = JSON.parse(fs.readFileSync(settingsFilePath, "utf8"))
    // Check if the conda environment is defined in the settings file
    if (settings.condaPath !== undefined) {
      pythonEnvironment = settings.condaPath
    }
  }

  if (pythonEnvironment === undefined) {
    if (pythonEnvironment === undefined || pythonEnvironment === null) {
      let userPath = process.env.HOME
      let anacondaPath = getCondaPath(userPath)
      if (anacondaPath !== null) {
        // If a python environment is found, the path to the python executable is returned
        if (checkCondaEnvs(anacondaPath).includes(medCondaEnv)) {
          pythonEnvironment = getThePythonExecutablePath(anacondaPath, medCondaEnv)
        }
      }
    }
  }
  // If the python environment is found, the conda path is saved in the settings file if it is not already defined
  if (pythonEnvironment !== undefined && pythonEnvironment !== null) {
    if (settingsFound && settings.condaPath === undefined) {
      settings.condaPath = pythonEnvironment
      fs.writeFileSync(settingsFilePath, JSON.stringify(settings))
    }
  }
  return pythonEnvironment
}

/**
 * @description Returns the path to the conda directory
 * @param {String} parentPath The path to the parent directory
 * @returns {String} The path to the conda directory
 */
function getCondaPath(parentPath) {
  let condaPath = null
  const possibleCondaPaths = ["anaconda3", "miniconda3", "anaconda", "miniconda", "Anaconda3", "Miniconda3", "Anaconda", "Miniconda"]
  condaPath = checkDirectories(parentPath, possibleCondaPaths)
  if (condaPath === null) {
    if (process.platform !== "win32") {
      let condaPathTemp = path.join(parentPath, "opt")
      condaPath = checkDirectories(condaPathTemp, possibleCondaPaths)
      if (condaPath === null) {
        condaPathTemp = path.join(parentPath, "bin")
        condaPath = checkDirectories(condaPathTemp, possibleCondaPaths)
      }
    } else {
      parentPath = "C:\\"
      let condaPathTemp = path.join(parentPath, "ProgramData")
      condaPath = checkDirectories(condaPathTemp, possibleCondaPaths)
      if (condaPath === null) {
        condaPathTemp = path.join(parentPath, "Program Files")
        condaPath = checkDirectories(condaPathTemp, possibleCondaPaths)
        if (condaPath === null) {
          condaPathTemp = path.join(parentPath, "Program Files (x86)")
          condaPath = checkDirectories(condaPathTemp, possibleCondaPaths)
        }
      }
    }
    if (process.platform == "darwin" && condaPath === null) {
      parentPath = "/opt/homebrew"
      condaPath = checkDirectories(parentPath, possibleCondaPaths)
    }
    if (condaPath === null && process.platform !== "darwin") {
      console.log("No conda environment found")
      dialog.showMessageBoxSync({
        type: "error",
        title: "No conda environment found",
        message: "No conda environment found. Please install anaconda or miniconda and try again."
      })
    }
  }
  return condaPath
}

/**
 * Checks if a list of directories exists from a parent directory
 * @param {String} parentPath The path to the parent directory
 * @param {Array} directories The list of directories to check
 * @returns {String} The path to the directory that exists
 */
function checkDirectories(parentPath, directories) {
  let directoryPath = null
  directories.forEach((directory) => {
    if (directoryPath === null) {
      let directoryPathTemp = path.join(parentPath, directory)
      console.log("directoryPathTemp: ", directoryPathTemp)
      if (fs.existsSync(directoryPathTemp)) {
        console.log("directoryPathTemp EXISTS: ", directoryPathTemp)
        directoryPath = directoryPathTemp
      }
    }
  })
  return directoryPath
}

/**
 * @description Returns the condas environments
 * @param {String} condaPath The path to the conda environment
 * @returns {Array} The condas environments
 */
function checkCondaEnvs(condaPath) {
  let envsPath = path.join(condaPath, "envs")
  let envs = []
  if (fs.existsSync(envsPath)) {
    envs = fs.readdirSync(envsPath)
  }
  return envs
}

/**
 * @description Returns the path to the python executable
 * @param {String} condaPath The path to the conda environment
 * @param {String} envName The name of the conda environment
 * @returns {String} The path to the python executable
 */
function getThePythonExecutablePath(condaPath, envName) {
  // Returns the path to the python executable
  let pythonExecutablePath = null
  if (process.platform == "win32") {
    pythonExecutablePath = path.join(condaPath, "envs", envName, "python.exe")
  } else {
    pythonExecutablePath = path.join(condaPath, "envs", envName, "bin", "python")
  }
  return pythonExecutablePath
}

export function getBundledPythonEnvironment() {
  let pythonEnvironment = null

  let bundledPythonPath = null
  const pythonExecutableName = process.platform == "win32" ? "python.exe" : path.join("bin", "python")

  if (process.env.NODE_ENV === "production") {
    // Get the user path followed by .mediml
    let userPath = getHomePath()
    let medomicsPath = path.join(userPath, ".mediml")

    // Check if the .mediml directory exists
    if (fs.existsSync(medomicsPath)) {
      // Check if the python directory exists
      let pythonPath = path.join(medomicsPath, "python")
      if (fs.existsSync(pythonPath)) {
        bundledPythonPath = pythonPath
      }
    } else {
      // Create the .mediml directory
      fs.mkdirSync(medomicsPath)
    }

    bundledPythonPath = path.join(userPath, ".mediml", "python")
  } else {
    // In development the installer uses <repo>/python. ~/.mediml/python is only used when it holds an executable:
    // a failed production install leaves it empty, which made Python undetected after a successful dev install
    const homePythonPath = path.join(getHomePath(), ".mediml", "python")
    if (fs.existsSync(path.join(homePythonPath, pythonExecutableName))) {
      bundledPythonPath = homePythonPath
    } else {
      bundledPythonPath = path.join(process.cwd(), "python")
    }
  }

  pythonEnvironment = path.join(bundledPythonPath, pythonExecutableName)
  if (!fs.existsSync(pythonEnvironment)) {
    pythonEnvironment = null
  }
  return pythonEnvironment
}

export function getRequirementsFilePath() {
  const requirementsFileName = process.platform === "darwin" ? "requirements_mac.txt" : "requirements.txt"
  const pythonEnvDir = process.env.NODE_ENV === "production" ? path.join(process.resourcesPath, "pythonEnv") : path.join(process.cwd(), "pythonEnv")
  return path.join(pythonEnvDir, requirementsFileName)
}

/**
 * @description On macOS, lightgbm and xgboost need an OpenMP library (libomp.dylib) that their pip packages do not include.
 *              scikit-learn bundles it, so its folder is given to macOS as a fallback library folder.
 *              The scripts run by the Go server get it from go_server/src/openmp.go, which must be kept in sync.
 * @param {String} pythonPath The path to the python executable
 * @returns {Object} The environment variables to add when running Python, empty if there are none to add
 */
export function getOpenMPEnvironment(pythonPath) {
  if (process.platform !== "darwin" || !pythonPath) return {}
  const libPath = path.join(path.dirname(path.dirname(pythonPath)), "lib")
  if (!fs.existsSync(libPath)) return {}
  const openMPFolder = fs
    .readdirSync(libPath)
    .filter((name) => name.startsWith("python3"))
    .map((name) => path.join(libPath, name, "site-packages", "sklearn", ".dylibs"))
    .find((folder) => fs.existsSync(path.join(folder, "libomp.dylib")))
  if (!openMPFolder) return {}
  // Setting the variable replaces the default folders of macOS, so they are kept explicitly
  return { DYLD_FALLBACK_LIBRARY_PATH: `${openMPFolder}:${process.env.DYLD_FALLBACK_LIBRARY_PATH || "/usr/local/lib:/usr/lib"}` }
}

/**
 * @description Checks that the machine learning packages can be loaded: pip succeeds even when a system library they need is missing
 * @param {String} pythonPath The path to the python executable
 * @throws {Error} If they can not be loaded, with a single-line message to display to the user
 */
export async function verifyPythonPackages(pythonPath) {
  try {
    await execFilePromise(pythonPath, ["-c", "import sklearn, lightgbm, xgboost"], {
      env: { ...process.env, ...getOpenMPEnvironment(pythonPath) },
      maxBuffer: INSTALLATION_MAX_BUFFER
    })
  } catch (error) {
    console.error("The machine learning packages could not be loaded:", error)
    const details = String(error.stderr || error.message)
    const reason = details.split("\n").find((line) => /^\S*(Error|Exception)\b.*:/.test(line)) || details.trim().split("\n").pop()
    const hint = process.platform === "darwin" && details.includes("libomp") ? " The OpenMP library is missing: run \"brew install libomp\" in a terminal, then try again." : ""
    throw new Error(`the packages were installed, but the machine learning ones (lightgbm, xgboost) could not be loaded.${hint} Details: ${reason.trim()}`)
  }
}

export async function installRequiredPythonPackages(mainWindow) {
  await installPythonPackage(mainWindow, getBundledPythonEnvironment(), null, getRequirementsFilePath(), (fraction) => sendPythonInstallationProgress(mainWindow, 99 * fraction))
  await verifyPythonPackages(getBundledPythonEnvironment())
  sendPythonInstallationProgress(mainWindow, 100)
}

/**
 * @description Sends the progress of the Python installation (0 to 100) to the first setup modal
 */
function sendPythonInstallationProgress(mainWindow, progress) {
  mainWindow.webContents.send("pythonInstallationProgress", Math.round(Math.min(100, Math.max(0, progress)) * 10) / 10)
}

// pip's package name normalization (PEP 503), to match the names of its output against the ones of its report
const normalizePackageName = (name) => name.toLowerCase().replace(/[-_.]+/g, "-")

/**
 * @returns {Function} A stdout "data" listener calling `onLine` with each complete, trimmed line of the output
 */
function lineListener(onLine) {
  let pending = ""
  return (data) => {
    const lines = (pending + data).split(/\r?\n/)
    pending = lines.pop()
    lines.forEach((line) => onLine(line.trim()))
  }
}

/**
 * @description Resolves the requirements without installing them (pip --dry-run), to know every package
 *              (dependencies included) the installation will collect and track its progress package by package
 * @returns {Promise<Set<String>>} The normalized names of the packages to install, empty if they could not be resolved
 */
async function getPackagesToInstall(pythonPath, requirementsFilePath, mainWindow) {
  const reportPath = path.join(os.tmpdir(), `mediml-pip-report-${Date.now()}.json`)
  try {
    await runInstallationStep(`"${pythonPath}" -m pip install --dry-run --ignore-installed --report "${reportPath}" -r "${requirementsFilePath}"`, "Python Package Resolution", mainWindow)
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"))
    return new Set(report.install.map((item) => normalizePackageName(item.metadata.name)))
  } catch (error) {
    // Only the progress tracking is lost, the installation itself still runs
    console.warn("Could not resolve the python packages to install:", error)
    return new Set()
  } finally {
    fs.rmSync(reportPath, { force: true })
  }
}

// Runs inside the target Python so specifiers (>=, <, ~=, markers) are evaluated by pip's own
// packaging library, against the versions that interpreter actually sees.
const MISSING_REQUIREMENTS_SNIPPET = `
import json, sys
from importlib import metadata
try:
    from packaging.requirements import Requirement
except ImportError:
    from pip._vendor.packaging.requirements import Requirement
missing = []
for line in open(sys.argv[1], encoding="utf-8"):
    line = line.split("#")[0].strip()
    if not line or line.startswith("-"):
        continue
    req = Requirement(line)
    if req.marker is not None and not req.marker.evaluate():
        continue
    try:
        installed = metadata.version(req.name)
    except metadata.PackageNotFoundError:
        installed = None
    if installed is None or not req.specifier.contains(installed, prereleases=True):
        missing.append({"requirement": line, "name": req.name, "installed": installed})
print(json.dumps(missing))
`

/**
 * @description Lists the requirements of `requirementsFilePath` that `pythonPath` does not satisfy.
 * @returns {Array<{requirement: String, name: String, installed: String|null}>} `installed` is null when
 *   the package is absent, else the installed version that fails the specifier.
 */
export function getMissingPythonRequirements(pythonPath = null, requirementsFilePath = null) {
  pythonPath = pythonPath || getBundledPythonEnvironment()
  requirementsFilePath = requirementsFilePath || getRequirementsFilePath()
  const output = execFileSync(pythonPath, ["-c", MISSING_REQUIREMENTS_SNIPPET, requirementsFilePath], { encoding: "utf8" })
  return JSON.parse(output.trim().split("\n").pop())
}

export function checkPythonRequirements(pythonPath = null, requirementsFilePath = null) {
  try {
    const missing = getMissingPythonRequirements(pythonPath, requirementsFilePath)
    console.log("Missing python requirements: " + JSON.stringify(missing))
    return missing.length === 0
  } catch (error) {
    console.warn("Could not check python requirements:", error)
    return false
  }
}

/**
 * @description pip-installs `requirements` (specifier strings such as "pydantic<2") into `pythonPath`,
 * streaming pip's output to the notification area.
 * @returns {Promise<{success: Boolean, code: Number, error: String|undefined}>} `error` is set when pip succeeded
 *   but the machine learning packages can not be loaded
 */
export function installPythonRequirements(mainWindow, pythonPath, requirements) {
  return new Promise((resolve) => {
    // spawn, not exec: no shell, so "<"/">" in specifiers are not parsed as redirections.
    const child = spawn(pythonPath, ["-m", "pip", "install", ...requirements])
    execCallbacksForChildWithNotifications(child, "Python Package Installation", mainWindow)
    child.on("error", (error) => {
      console.error("pip install failed to start:", error)
      resolve({ success: false, code: -1 })
    })
    child.on("close", (code) => {
      if (code !== 0) return resolve({ success: false, code })
      verifyPythonPackages(pythonPath)
        .then(() => resolve({ success: true, code }))
        .catch((error) => resolve({ success: false, code, error: error.message }))
    })
  })
}

export function getInstalledPythonPackages(pythonPath = null) {
  let pythonPackages = []
  if (pythonPath === null) {
    // On Windows the app uses the bundled python, and getPythonEnvironment throws there (process.env.HOME is not defined)
    pythonPath = process.platform === "win32" ? getBundledPythonEnvironment() : getPythonEnvironment()
  }

  let pythonPackagesOutput = ""
  try {
    pythonPackagesOutput = execSync(`"${pythonPath}" -m pip list --format=json`).toString()
  } catch (error) {
    console.warn("Error retrieving python packages:", error)
  }
  try {
    pythonPackages = JSON.parse(pythonPackagesOutput)
  } catch (error) {
    console.warn(error)
  }
  return pythonPackages
}

/**
 * @param {Function} onProgress Called with the progress of the installation, from 0 to 1
 */
export async function installPythonPackage(mainWindow, pythonPath, packageName = null, requirementsFilePath = null, onProgress = () => {}) {
  console.log("Installing python package: ", packageName, requirementsFilePath, " with pythonPath: ", pythonPath)
  onProgress(0)
  await runInstallationStep(`"${pythonPath}" -m pip install --upgrade pip`, "Python pip Upgrade", mainWindow)
  onProgress(0.05)
  if (requirementsFilePath !== null) {
    const packagesToInstall = await getPackagesToInstall(pythonPath, requirementsFilePath, mainWindow)
    onProgress(0.15)
    // pip prints one of these lines for each package it handles: 15% to 90% advances package by package,
    // then the installation of the collected packages (silent) runs until pip exits
    const collectedPackages = new Set()
    const onLine = (line) => {
      const match = line.match(/^(?:Collecting|Requirement already satisfied:)\s+([A-Za-z0-9][A-Za-z0-9._-]*)/)
      if (match && packagesToInstall.has(normalizePackageName(match[1]))) {
        collectedPackages.add(normalizePackageName(match[1]))
        onProgress(0.15 + (0.75 * collectedPackages.size) / packagesToInstall.size)
      } else if (line.startsWith("Installing collected packages")) {
        onProgress(0.9)
      }
    }
    await runInstallationStep(`"${pythonPath}" -m pip install -r "${requirementsFilePath}"`, "Python Package Installation from requirements", mainWindow, lineListener(onLine))
  } else {
    await runInstallationStep(`"${pythonPath}" -m pip install ${packageName}`, "Python Package Installation", mainWindow)
  }
  onProgress(1)
}

export function execCallbacksForChildWithNotifications(child, id, mainWindow) {
  mainWindow.webContents.send("notification", { id: id, message: `Starting...`, header: `${id} in progress` })
  child.stdout.on("data", (data) => {
    mainWindow.webContents.send("notification", { id: id, message: `stdout: ${data}`, header: `${id} in progress` })
  })
  child.stderr.on("data", (data) => {
    mainWindow.webContents.send("notification", { id: id, message: `stderr: ${data}`, header: `${id} Error` })
  })
  child.on("close", (code) => {
    mainWindow.webContents.send("notification", { id: id, message: `${id} exited with code ${code}`, header: `${id} Finished` })
  })
}

function getHomePath() {
  let homePath = null
  if (process.platform === "win32") {
    homePath = process.env.USERPROFILE
  } else {
    homePath = process.env.HOME
  }
  return homePath
}

export async function installBundledPythonExecutable(mainWindow) {
  let bundledPythonPath = null

  let medomicsPath = null
  let pythonParentFolderExtractString = ""
  if (process.env.NODE_ENV === "production") {
    console.log("getHomePath(): ", getHomePath())
    let userPath = getHomePath()

    medomicsPath = path.join(userPath, ".mediml")
    pythonParentFolderExtractString = "-C " + medomicsPath
    let pythonPath = path.join(medomicsPath, "python")
    // Check if the .mediml directory exists
    if (fs.existsSync(medomicsPath)) {
      // Check if the python directory exists
      if (fs.existsSync(pythonPath)) {
        bundledPythonPath = pythonPath
      } else {
        fs.mkdirSync(pythonPath)
      }
    } else {
      // Create the .mediml directory
      fs.mkdirSync(medomicsPath)
      fs.mkdirSync(pythonPath)
    }
    bundledPythonPath = pythonPath
  } else {
    bundledPythonPath = path.join(process.cwd(), "python")
  }
  // Check if the python executable is already installed
  let pythonExecutablePath = null
  if (process.platform == "win32") {
    pythonExecutablePath = path.join(bundledPythonPath, "python.exe")
  } else {
    pythonExecutablePath = path.join(bundledPythonPath, "bin", "python")
  }
  // Progress of the steps: download 0-20%, extraction 20-30%, packages 30-99%, 100% once Python is verified
  const onPackagesProgress = (fraction) => sendPythonInstallationProgress(mainWindow, 30 + 69 * fraction)
  if (!fs.existsSync(pythonExecutablePath)) {
    sendPythonInstallationProgress(mainWindow, 0)
    // If the python executable is not installed, download the python executable
    if (process.platform == "win32") {
      // Download the python executable
      let url = "https://github.com/indygreg/python-build-standalone/releases/download/20240224/cpython-3.9.18+20240224-x86_64-pc-windows-msvc-shared-install_only.tar.gz"
      let outputFileName = "cpython-3.9.18+20240224-x86_64-pc-windows-msvc-shared-install_only.tar.gz"

      let downloadPromise = exec(`wget ${url} -O ${outputFileName}`, { shell: "powershell.exe" })

      execCallbacksForChildWithNotifications(downloadPromise.child, "Python Downloading", mainWindow)

      const { stdout, stderr } = await downloadPromise
      sendPythonInstallationProgress(mainWindow, 20)
      let extractCommand = `tar -xvf ${outputFileName} ${pythonParentFolderExtractString}`
      let extractionPromise = exec(extractCommand, { shell: "powershell.exe" })
      execCallbacksForChildWithNotifications(extractionPromise.child, "Python Exec. Extracting", mainWindow)

      const { stdout: extrac, stderr: extracErr } = await extractionPromise
      sendPythonInstallationProgress(mainWindow, 30)

      // Install the required python packages
      await installPythonPackage(mainWindow, pythonExecutablePath, null, getRequirementsFilePath(), onPackagesProgress)
      let removeCommand = `rm ${outputFileName}`
      let removePromise = exec(removeCommand, { shell: "powershell.exe" })
      execCallbacksForChildWithNotifications(removePromise.child, "Python Exec. Removing", mainWindow)
      const { stdout: remove, stderr: removeErr } = await removePromise
    } else {
      // macOS and Linux: the archive extracts to a "python" folder, so it is extracted in the parent of bundledPythonPath
      let file = null
      if (process.platform == "darwin") {
        // Apple Silicon is detected from the hardware, as process.arch is x64 when the app runs under Rosetta
        file = isAppleSilicon() ? "cpython-3.9.18+20240224-aarch64-apple-darwin-install_only.tar.gz" : "cpython-3.9.18+20240224-x86_64-apple-darwin-install_only.tar.gz"
      } else {
        file = process.arch === "arm64" ? "cpython-3.9.18+20240224-aarch64-unknown-linux-gnu-install_only.tar.gz" : "cpython-3.9.18+20240224-x86_64_v3-unknown-linux-gnu-install_only.tar.gz"
      }
      const url = `https://github.com/indygreg/python-build-standalone/releases/download/20240224/${file}`
      // The archive is downloaded to an absolute temporary path: the working directory of a packaged app is not
      // writable (it is "/" on macOS), so a relative download fails and the extraction finds no archive
      const archivePath = path.join(os.tmpdir(), file)
      const extractFolder = path.dirname(bundledPythonPath)

      await runInstallationStep(`curl -fSL --retry 3 -o "${archivePath}" "${url}"`, "Python Downloading", mainWindow)
      sendPythonInstallationProgress(mainWindow, 20)
      await runInstallationStep(`tar -xzf "${archivePath}" -C "${extractFolder}"`, "Python Exec. Extracting", mainWindow)
      await runInstallationStep(`rm -f "${archivePath}"`, "Python Exec. Removing", mainWindow)
      sendPythonInstallationProgress(mainWindow, 30)

      if (!fs.existsSync(pythonExecutablePath)) {
        throw new Error(`Python was extracted but its executable was not found at ${pythonExecutablePath}`)
      }
      // Install the required python packages
      await installPythonPackage(mainWindow, pythonExecutablePath, null, getRequirementsFilePath(), onPackagesProgress)
    }
  }
  const installed = getBundledPythonEnvironment() !== null
  if (installed) await verifyPythonPackages(getBundledPythonEnvironment())
  if (installed) sendPythonInstallationProgress(mainWindow, 100)
  return installed
}

/**
 * @description Runs one step of an installation, streaming its output to the notification area
 * @param {String} command The shell command to run
 * @param {String} id The notification id, its header must name what is installed (e.g. "Python", "MongoDB")
 * @param {BrowserWindow} mainWindow The main window, receiving the notifications
 * @param {Function} onStdout Optional listener of the command's stdout "data" events
 * @returns {Promise<{stdout: String, stderr: String}>} Rejects with the output of the command if it fails
 */
export async function runInstallationStep(command, id, mainWindow, onStdout = null) {
  // pip and tar are verbose, the default 1 MB buffer would kill them before they finish
  const promise = exec(command, { maxBuffer: INSTALLATION_MAX_BUFFER })
  execCallbacksForChildWithNotifications(promise.child, id, mainWindow)
  if (onStdout) promise.child.stdout.on("data", onStdout)
  return promise
}

/**
 * @returns {Boolean} True on an Apple Silicon Mac, even when the app runs under Rosetta
 */
export function isAppleSilicon() {
  if (process.arch === "arm64") return true
  try {
    return execSync("sysctl -n hw.optional.arm64", { encoding: "utf8" }).trim() === "1"
  } catch (error) {
    return false
  }
}
