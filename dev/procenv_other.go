//go:build !darwin

package dev

import (
	"fmt"
	"os"
)

// processEnv is the environment pid started with, which Linux gives for this
// user's processes.
func processEnv(pid int) (map[string]string, error) {
	b, err := os.ReadFile(fmt.Sprintf("/proc/%d/environ", pid))
	if err != nil {
		return nil, err
	}
	return parseEnv(b), nil
}

// processRoot is where this process finds the files pid sees at /, which
// differ for one in a container or a sandbox.
func processRoot(pid int) string { return fmt.Sprintf("/proc/%d/root/", pid) }
