package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func workspaceServer(t *testing.T) (*httptest.Server, string) {
	t.Helper()
	dir := t.TempDir()
	root := filepath.Join(dir, "workspace")
	if err := os.Mkdir(root, 0o750); err != nil {
		t.Fatal(err)
	}
	store, err := NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	access, err := NewAccessStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	api := &API{store: store, access: access, name: "test", started: time.Now(), token: "secret", workspace: root}
	srv := httptest.NewServer(withAuth(routesFor(api), "secret", access))
	t.Cleanup(srv.Close)
	return srv, root
}

func TestWorkspaceCRUDStaysInsideRoot(t *testing.T) {
	srv, root := workspaceServer(t)
	annaAccess, annaToken := issueCode(t, srv, "Анна")
	_ = annaAccess

	code, raw := do(t, srv, http.MethodGet, "/api/server", nil, "secret")
	if code != http.StatusOK || !decode[map[string]any](t, raw)["workspace"].(bool) {
		t.Fatalf("владелец не видит workspace: %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodGet, "/api/server", nil, annaToken)
	if code != http.StatusOK || decode[map[string]any](t, raw)["workspace"].(bool) {
		t.Fatalf("гость увидел workspace: %d %s", code, raw)
	}

	code, raw = do(t, srv, http.MethodPost, "/api/workspace/dir", map[string]any{"path": "notes"}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("папка: %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodPut, "/api/workspace/file", map[string]any{
		"path": "notes/plan.md", "content": "# план",
	}, "secret")
	if code != http.StatusOK {
		t.Fatalf("запись: %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodGet, "/api/workspace?path=notes", nil, "secret")
	if code != http.StatusOK {
		t.Fatalf("список: %d %s", code, raw)
	}
	listed := decode[struct {
		Items []WorkspaceEntry `json:"items"`
	}](t, raw)
	if len(listed.Items) != 1 || listed.Items[0].Name != "plan.md" {
		t.Fatalf("список notes: %+v", listed.Items)
	}
	code, raw = do(t, srv, http.MethodGet, "/api/workspace/file?path="+url.QueryEscape("notes/plan.md"), nil, "secret")
	if code != http.StatusOK || decode[map[string]any](t, raw)["content"] != "# план" {
		t.Fatalf("чтение: %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodPost, "/api/workspace/rename", map[string]any{
		"path": "notes/plan.md", "to": "notes/done.md",
	}, "secret")
	if code != http.StatusOK {
		t.Fatalf("переименование: %d %s", code, raw)
	}
	if _, err := os.Stat(filepath.Join(root, "notes", "done.md")); err != nil {
		t.Fatal("файл не переименован")
	}
	code, _ = do(t, srv, http.MethodGet, "/api/workspace/file?path="+url.QueryEscape("../secret"), nil, "secret")
	if code != http.StatusBadRequest {
		t.Fatalf("путь наружу: %d", code)
	}
	code, _ = do(t, srv, http.MethodGet, "/api/workspace", nil, annaToken)
	if code != http.StatusForbidden {
		t.Fatalf("гость открыл workspace: %d", code)
	}
	code, raw = do(t, srv, http.MethodDelete, "/api/workspace?path="+url.QueryEscape("notes/done.md"), nil, "secret")
	if code != http.StatusOK {
		t.Fatalf("удаление: %d %s", code, raw)
	}
	if _, err := os.Stat(filepath.Join(root, "notes", "done.md")); !os.IsNotExist(err) {
		t.Fatal("файл остался после удаления")
	}
}
