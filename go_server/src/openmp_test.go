package src

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
)

func TestFindBundledOpenMP(t *testing.T) {
	env := t.TempDir()
	python := filepath.Join(env, "bin", "python")
	if got := findBundledOpenMP(python); got != "" {
		t.Fatalf("no library: got %q", got)
	}
	folder := filepath.Join(env, "lib", "python3.9", "site-packages", "sklearn", ".dylibs")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "libomp.dylib"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := findBundledOpenMP(python); got != folder {
		t.Fatalf("got %q, want %q", got, folder)
	}
	if got := findBundledOpenMP(""); got != "" {
		t.Fatalf("no python: got %q", got)
	}
}

func TestWithDyldFallback(t *testing.T) {
	got := withDyldFallback([]string{"A=1"}, "/omp")
	want := []string{"A=1", "DYLD_FALLBACK_LIBRARY_PATH=/omp:/usr/local/lib:/usr/lib"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	got = withDyldFallback([]string{"DYLD_FALLBACK_LIBRARY_PATH=/mine", "A=1"}, "/omp")
	want = []string{"A=1", "DYLD_FALLBACK_LIBRARY_PATH=/omp:/mine"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// Trains lightgbm and xgboost models with the environment given to the scripts. It needs a Python executable with the
// packages of requirements_mac.txt, and is only meaningful without Homebrew's libomp (see checkPythonMacOS.yml).
func TestMachineLearningPackages(t *testing.T) {
	python := os.Getenv("MEDIML_TEST_PYTHON")
	if python == "" {
		t.Skip("MEDIML_TEST_PYTHON is not set")
	}
	script := filepath.Join(t.TempDir(), "train.py")
	// n_jobs=2 starts worker processes, which must also find the library
	code := `
import numpy as np
from joblib import Parallel, delayed
from lightgbm import LGBMClassifier
from pycaret.classification import ClassificationExperiment
from xgboost import XGBClassifier

if __name__ == "__main__":
    X = np.random.RandomState(0).rand(100, 4)
    y = (X[:, 0] > 0.5).astype(int)
    for model in (LGBMClassifier(n_estimators=5, verbose=-1), XGBClassifier(n_estimators=5)):
        model.fit(X, y)
        assert min(Parallel(n_jobs=2)(delayed(model.score)(X, y) for _ in range(2))) > 0.8
    import pandas as pd
    data = pd.DataFrame(X, columns=list("abcd")).assign(target=y)
    ClassificationExperiment().setup(data, target="target", html=False, verbose=False, session_id=0)
`
	if err := os.WriteFile(script, []byte(code), 0o644); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(python, script)
	cmd.Dir = t.TempDir()
	cmd.Env = pythonScriptEnv(python)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, output)
	}
}
