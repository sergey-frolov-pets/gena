package main

import (
	"errors"
	"net/http"
	"path/filepath"
)

func (a *API) projectGitRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects/{id}/git", a.listProjectGit)
	mux.HandleFunc("GET /api/projects/{id}/git/file", a.getProjectGitFile)
	mux.HandleFunc("GET /api/projects/{id}/git/history", a.projectGitHistory)
	mux.HandleFunc("GET /api/projects/{id}/git/log", a.projectGitLog)
	mux.HandleFunc("GET /api/projects/{id}/git/zip", a.zipProjectGit)
	mux.HandleFunc("POST /api/projects/{id}/git/file", a.saveProjectGitFile)
	mux.HandleFunc("POST /api/projects/{id}/git/restore", a.restoreProjectGitFile)
}

func (a *API) projectGitAccess(w http.ResponseWriter, r *http.Request) (Person, Project, bool) {
	person, ok := a.peopleActor(w, r)
	if !ok {
		return Person{}, Project{}, false
	}
	projectID := r.PathValue("id")
	if !principalOf(r).CanSeeProject(projectID) {
		writeError(w, http.StatusNotFound, "не найдено")
		return Person{}, Project{}, false
	}
	project, err := a.store.GetProject(projectID)
	if err != nil {
		writeError(w, http.StatusNotFound, "не найдено")
		return Person{}, Project{}, false
	}
	if !a.projectGitVisible(person, project.ID, principalOf(r)) {
		writeError(w, http.StatusNotFound, "не найдено")
		return Person{}, Project{}, false
	}
	return person, project, true
}

func (a *API) projectGitVisible(person Person, projectID string, principal Principal) bool {
	if a.people == nil {
		return placeManages(person)
	}
	for _, room := range a.people.ListRooms() {
		if room.Kind == "project" && room.ProjectID == projectID {
			return a.roomVisible(person, room, principal)
		}
	}
	return placeManages(person)
}

func (a *API) listProjectGit(w http.ResponseWriter, r *http.Request) {
	_, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	files, err := listGitFiles(a.store.DataDir(), project.ID)
	if err != nil {
		a.fail(w, err, "не прочитал репозиторий проекта")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": files})
}

func (a *API) getProjectGitFile(w http.ResponseWriter, r *http.Request) {
	_, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	file, err := readGitFile(a.store.DataDir(), project.ID, r.URL.Query().Get("path"), r.URL.Query().Get("rev"))
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, file)
}

func (a *API) projectGitHistory(w http.ResponseWriter, r *http.Request) {
	_, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	items, err := gitHistory(a.store.DataDir(), project.ID, r.URL.Query().Get("path"))
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a *API) projectGitLog(w http.ResponseWriter, r *http.Request) {
	_, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	items, err := gitLog(a.store.DataDir(), project.ID)
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (a *API) zipProjectGit(w http.ResponseWriter, r *http.Request) {
	_, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	folder, err := prepareGitArchive(a.store.DataDir(), project.ID, r.URL.Query().Get("path"))
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	name := project.Name
	if folder != "" {
		name += "-" + filepath.Base(folder)
	}
	name += ".zip"
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", contentDisposition(name, false))
	w.WriteHeader(http.StatusOK)
	_ = writeGitArchive(w, a.store.DataDir(), project.ID, folder)
}

func (a *API) saveProjectGitFile(w http.ResponseWriter, r *http.Request) {
	person, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	if !a.requireProjectWrite(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGitFileBytes+1<<20)
	var body struct {
		Path    string `json:"path"`
		Content string `json:"content"`
		Base    string `json:"base"`
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	file, err := saveGitFile(a.store.DataDir(), project.ID, body.Path, body.Content, body.Base, body.Message, person.Name)
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, file)
}

func (a *API) restoreProjectGitFile(w http.ResponseWriter, r *http.Request) {
	person, project, ok := a.projectGitAccess(w, r)
	if !ok {
		return
	}
	if !a.requireProjectWrite(w, r) {
		return
	}
	var body struct {
		Path    string `json:"path"`
		Rev     string `json:"rev"`
		Base    string `json:"base"`
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	file, err := restoreGitFile(a.store.DataDir(), project.ID, body.Path, body.Rev, body.Base, body.Message, person.Name)
	if err != nil {
		a.failProjectGit(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, file)
}

func (a *API) failProjectGit(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrGitPath):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, ErrGitConflict):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, ErrGitMissing):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrArtifactTooLarge), errors.Is(err, ErrGitZipLarge):
		writeError(w, http.StatusRequestEntityTooLarge, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
