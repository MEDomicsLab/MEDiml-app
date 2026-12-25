package src

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const dyldFallbackVariable = "DYLD_FALLBACK_LIBRARY_PATH"

// pythonScriptEnv returns the environment of the Python scripts, or nil to inherit the server's one.
//
// On macOS, the pip packages of lightgbm and xgboost do not include the OpenMP library they need (libomp.dylib):
// they only look for it in the Homebrew and MacPorts folders, and pycaret fails without it. scikit-learn bundles
// that library, so its folder is given to macOS as a fallback, used only when the library is not found elsewhere.
//
// It is set here and not in the Electron app: macOS removes the DYLD_* variables given to a program signed with
// the hardened runtime, which the server is when the app is signed with a Developer ID certificate.
func pythonScriptEnv(pythonPath string) []string {
	if runtime.GOOS != "darwin" {
		return nil
	}
	openMPFolder := findBundledOpenMP(pythonPath)
	if openMPFolder == "" {
		return nil
	}
	return withDyldFallback(os.Environ(), openMPFolder)
}

// findBundledOpenMP returns the folder of scikit-learn's libomp.dylib in the environment of the Python
// executable (<env>/bin/python), or an empty string if there is none (e.g. conda provides its own library).
func findBundledOpenMP(pythonPath string) string {
	if pythonPath == "" {
		return ""
	}
	envFolder := filepath.Dir(filepath.Dir(pythonPath))
	matches, err := filepath.Glob(filepath.Join(envFolder, "lib", "python3*", "site-packages", "sklearn", ".dylibs", "libomp.dylib"))
	if err != nil || len(matches) == 0 {
		return ""
	}
	return filepath.Dir(matches[0])
}

// withDyldFallback adds the folder to the fallback library folders of the environment
func withDyldFallback(env []string, folder string) []string {
	// Setting the variable replaces the default folders of macOS, so they are kept explicitly
	fallback := "/usr/local/lib:/usr/lib"
	result := make([]string, 0, len(env)+1)
	for _, entry := range env {
		if value, found := strings.CutPrefix(entry, dyldFallbackVariable+"="); found {
			if value != "" {
				fallback = value
			}
			continue
		}
		result = append(result, entry)
	}
	return append(result, dyldFallbackVariable+"="+folder+":"+fallback)
}
