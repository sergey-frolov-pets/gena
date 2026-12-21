package main

import (
	"encoding/base64"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

func (a *API) workspaceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workspace", a.listWorkspaceHTTP)
	mux.HandleFunc("GET /api/workspace/file", a.getWorkspaceFile)
	mux.HandleFunc("PUT /api/workspace/file", a.putWorkspaceFile)
	mux.HandleFunc("POST /api/workspace/dir", a.postWorkspaceDir)
	mux.HandleFunc("POST /api/workspace/rename", a.renameWorkspaceHTTP)
	mux.HandleFunc("DELETE /api/workspace", a.deleteWorkspaceHTTP)
	mux.HandleFunc("GET /api/workspace/download", a.downloadWorkspaceFile)
}

func (a *API) workspaceOwner(w http.ResponseWriter, r *http.Request) bool {
	if !principalOf(r).IsOwner() {
		writeError(w, http.StatusForbidden, "workspace доступен владельцу сервера")
		return false
	}
	if strings.TrimSpace(a.workspace) == "" {
		writeError(w, http.StatusNotFound, "workspace не задан")
		return false
	}
	return true
}

func (a *API) listWorkspaceHTTP(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	items, err := a.listWorkspace(r.URL.Query().Get("path"))
	if err != nil {
		a.failWorkspace(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a *API) getWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	path, body, err := a.readWorkspaceFile(r.URL.Query().Get("path"))
	if err != nil {
		a.failWorkspace(w, err)
		return
	}
	payload := map[string]any{"path": path}
	if utf8.Valid(body) {
		payload["content"] = string(body)
		payload["encoding"] = "utf8"
	} else {
		payload["content"] = base64.StdEncoding.EncodeToString(body)
		payload["encoding"] = "base64"
	}
	writeJSON(w, http.StatusOK, payload)
}

func (a *API) putWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxWorkspaceFileBytes*2)
	var body struct {
		Path     string `json:"path"`
		Content  string `json:"content"`
		Encoding string `json:"encoding"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if err := a.writeWorkspaceFile(body.Path, body.Content, body.Encoding); err != nil {
		a.failWorkspace(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": body.Path, "ok": true})
}

func (a *API) postWorkspaceDir(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	var body struct {
		Path string `json:"path"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if err := a.mkdirWorkspace(body.Path); err != nil {
		a.failWorkspace(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"path": body.Path, "ok": true})
}

func (a *API) renameWorkspaceHTTP(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	var body struct {
		Path string `json:"path"`
		To   string `json:"to"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if err := a.renameWorkspace(body.Path, body.To); err != nil {
		a.failWorkspace(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": body.To, "ok": true})
}

func (a *API) deleteWorkspaceHTTP(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	if err := a.deleteWorkspace(r.URL.Query().Get("path")); err != nil {
		a.failWorkspace(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *API) downloadWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	if !a.workspaceOwner(w, r) {
		return
	}
	path, body, err := a.readWorkspaceFile(r.URL.Query().Get("path"))
	if err != nil {
		a.failWorkspace(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", contentDisposition(filepath.Base(path), false))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func (a *API) failWorkspace(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrWorkspaceOff), errors.Is(err, ErrWorkspaceMissing):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrWorkspacePath), errors.Is(err, ErrWorkspaceDir):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, ErrWorkspaceLarge):
		writeError(w, http.StatusRequestEntityTooLarge, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
