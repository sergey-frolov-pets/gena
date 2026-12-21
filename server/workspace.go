package main

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// Workspace агента на той же машине, что gena-server.
// Путь наружу не отдаём: клиент видит только относительные имена.

const (
	maxWorkspacePathRunes = 240
	maxWorkspaceFileBytes = 20 << 20
	maxWorkspaceEntries   = 2000
)

var (
	ErrWorkspaceOff     = errors.New("workspace не задан")
	ErrWorkspacePath    = errors.New("путь workspace недопустим")
	ErrWorkspaceMissing = errors.New("файл не найден")
	ErrWorkspaceLarge   = errors.New("файл больше предела")
	ErrWorkspaceDir     = errors.New("это не файл")
)

type WorkspaceEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Dir   bool   `json:"dir"`
	Bytes int64  `json:"bytes"`
}

func cleanWorkspacePath(raw string, allowRoot bool) (string, error) {
	path := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	if path == "" || path == "." {
		if allowRoot {
			return "", nil
		}
		return "", ErrWorkspacePath
	}
	if strings.HasPrefix(path, "/") || utf8.RuneCountInString(path) > maxWorkspacePathRunes {
		return "", ErrWorkspacePath
	}
	clean := filepath.ToSlash(filepath.Clean(path))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", ErrWorkspacePath
	}
	for _, part := range strings.Split(clean, "/") {
		if part == "" || part == "." || part == ".." {
			return "", ErrWorkspacePath
		}
	}
	return clean, nil
}

func (a *API) workspaceRoot() (string, error) {
	root := strings.TrimSpace(a.workspace)
	if root == "" {
		return "", ErrWorkspaceOff
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(real)
	if err != nil || !info.IsDir() {
		return "", ErrWorkspaceOff
	}
	return real, nil
}

func insideRoot(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)))
}

// resolveWorkspace возвращает реальный путь внутри корня.
// Для ещё не созданного файла проверяется родитель.
func (a *API) resolveWorkspace(rel string, mustExist bool) (string, error) {
	root, err := a.workspaceRoot()
	if err != nil {
		return "", err
	}
	if rel == "" {
		return root, nil
	}
	joined := filepath.Join(root, filepath.FromSlash(rel))
	if !insideRoot(root, joined) {
		return "", ErrWorkspacePath
	}
	if mustExist {
		real, err := filepath.EvalSymlinks(joined)
		if err != nil {
			return "", ErrWorkspaceMissing
		}
		if !insideRoot(root, real) {
			return "", ErrWorkspacePath
		}
		return real, nil
	}
	parent := filepath.Dir(joined)
	realParent, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return "", ErrWorkspaceMissing
	}
	if !insideRoot(root, realParent) {
		return "", ErrWorkspacePath
	}
	return filepath.Join(realParent, filepath.Base(joined)), nil
}

func (a *API) listWorkspace(raw string) ([]WorkspaceEntry, error) {
	rel, err := cleanWorkspacePath(raw, true)
	if err != nil {
		return nil, err
	}
	dir, err := a.resolveWorkspace(rel, true)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return nil, ErrWorkspaceDir
	}
	items, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	root, err := a.workspaceRoot()
	if err != nil {
		return nil, err
	}
	out := make([]WorkspaceEntry, 0, len(items))
	for _, item := range items {
		if len(out) >= maxWorkspaceEntries {
			break
		}
		name := item.Name()
		child := name
		if rel != "" {
			child = rel + "/" + name
		}
		full := filepath.Join(dir, name)
		real, err := filepath.EvalSymlinks(full)
		if err != nil || !insideRoot(root, real) {
			continue
		}
		stat, err := os.Stat(real)
		if err != nil {
			continue
		}
		out = append(out, WorkspaceEntry{Name: name, Path: child, Dir: stat.IsDir(), Bytes: stat.Size()})
	}
	return out, nil
}

func (a *API) readWorkspaceFile(raw string) (string, []byte, error) {
	rel, err := cleanWorkspacePath(raw, false)
	if err != nil {
		return "", nil, err
	}
	full, err := a.resolveWorkspace(rel, true)
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", nil, ErrWorkspaceMissing
	}
	if info.IsDir() {
		return "", nil, ErrWorkspaceDir
	}
	if info.Size() > maxWorkspaceFileBytes {
		return "", nil, ErrWorkspaceLarge
	}
	body, err := os.ReadFile(full)
	if err != nil {
		return "", nil, err
	}
	return rel, body, nil
}

func decodeWorkspaceContent(content, encoding string) ([]byte, error) {
	if encoding == "base64" {
		body, err := base64.StdEncoding.DecodeString(content)
		if err != nil {
			return nil, ErrWorkspacePath
		}
		return body, nil
	}
	return []byte(content), nil
}

func (a *API) writeWorkspaceFile(raw, content, encoding string) error {
	rel, err := cleanWorkspacePath(raw, false)
	if err != nil {
		return err
	}
	body, err := decodeWorkspaceContent(content, encoding)
	if err != nil {
		return err
	}
	if len(body) > maxWorkspaceFileBytes {
		return ErrWorkspaceLarge
	}
	full, err := a.resolveWorkspace(rel, false)
	if err != nil {
		return err
	}
	if info, err := os.Stat(full); err == nil && info.IsDir() {
		return ErrWorkspaceDir
	}
	return os.WriteFile(full, body, 0o640)
}

func (a *API) mkdirWorkspace(raw string) error {
	rel, err := cleanWorkspacePath(raw, false)
	if err != nil {
		return err
	}
	full, err := a.resolveWorkspace(rel, false)
	if err != nil {
		return err
	}
	return os.Mkdir(full, 0o750)
}

func (a *API) renameWorkspace(raw, next string) error {
	from, err := cleanWorkspacePath(raw, false)
	if err != nil {
		return err
	}
	to, err := cleanWorkspacePath(next, false)
	if err != nil {
		return err
	}
	src, err := a.resolveWorkspace(from, true)
	if err != nil {
		return err
	}
	dst, err := a.resolveWorkspace(to, false)
	if err != nil {
		return err
	}
	if _, err := os.Stat(dst); err == nil {
		return errors.New("такое имя уже есть")
	}
	return os.Rename(src, dst)
}

func (a *API) deleteWorkspace(raw string) error {
	rel, err := cleanWorkspacePath(raw, false)
	if err != nil {
		return err
	}
	full, err := a.resolveWorkspace(rel, true)
	if err != nil {
		return err
	}
	root, err := a.workspaceRoot()
	if err != nil {
		return err
	}
	if full == root {
		return ErrWorkspacePath
	}
	return os.RemoveAll(full)
}
