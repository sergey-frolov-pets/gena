package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
)

// Артефакты проекта: список, сохранение, скачивание, правка подписи,
// удаление и zip. Права наследуются от проекта: смотреть — кому проект
// виден, менять — кому разрешено управлять проектами.

func (a *API) artifactRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/projects/{id}/artifacts", a.listArtifacts)
	mux.HandleFunc("POST /api/projects/{id}/artifacts", a.createArtifact)
	mux.HandleFunc("GET /api/projects/{id}/artifacts.zip", a.zipArtifacts)
	mux.HandleFunc("GET /api/projects/{id}/artifacts/{aid}", a.getArtifact)
	mux.HandleFunc("PATCH /api/projects/{id}/artifacts/{aid}", a.patchArtifact)
	mux.HandleFunc("DELETE /api/projects/{id}/artifacts/{aid}", a.deleteArtifact)

	mux.HandleFunc("GET /api/artifacts/limits", a.getArtifactLimits)
	mux.HandleFunc("PATCH /api/artifacts/limits", a.setArtifactLimits)
}

// artifactProject проверяет видимость проекта и отдаёт его имя.
// Если false — ответ уже отправлен.
func (a *API) artifactProject(w http.ResponseWriter, r *http.Request) (Project, bool) {
	projectID := r.PathValue("id")
	if !principalOf(r).CanSeeProject(projectID) {
		writeError(w, http.StatusNotFound, "не найдено")
		return Project{}, false
	}
	project, err := a.store.GetProject(projectID)
	if err != nil {
		a.fail(w, err, "не прочитал проект")
		return Project{}, false
	}
	return project, true
}

func (a *API) listArtifacts(w http.ResponseWriter, r *http.Request) {
	project, ok := a.artifactProject(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":  a.store.ListArtifacts(project.ID),
		"stats":  a.store.ArtifactStatsFor(project.ID),
		"limits": a.store.ArtifactLimits(),
	})
}

func (a *API) createArtifact(w http.ResponseWriter, r *http.Request) {
	if !a.requireProjectWrite(w, r) {
		return
	}
	project, ok := a.artifactProject(w, r)
	if !ok {
		return
	}
	limits := a.store.ArtifactLimits()
	// Base64 раздувает файл на треть: читаем с запасом, точный размер
	// проверит хранилище.
	r.Body = http.MaxBytesReader(w, r.Body, limits.MaxFileBytes*2+(1<<20))
	var body struct {
		Name      string `json:"name"`
		Mime      string `json:"mime"`
		Kind      string `json:"kind"`
		SessionID string `json:"sessionId"`
		MessageID string `json:"messageId"`
		Origin    string `json:"origin"`
		Note      string `json:"note"`
		Pinned    bool   `json:"pinned"`
		Data      []byte `json:"data"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	p := principalOf(r)
	author := strings.TrimSpace(p.Label)
	if author == "" {
		author = "владелец"
	}
	artifact, err := a.store.SaveArtifact(Artifact{
		ProjectID: project.ID,
		SessionID: body.SessionID,
		MessageID: body.MessageID,
		Origin:    body.Origin,
		Name:      body.Name,
		Mime:      body.Mime,
		Kind:      body.Kind,
		Note:      body.Note,
		Pinned:    body.Pinned,
		Author:    author,
	}, body.Data)
	if err != nil {
		a.fail(w, err, "не сохранил артефакт")
		return
	}
	writeJSON(w, http.StatusCreated, artifact)
}

func (a *API) getArtifact(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.artifactProject(w, r); !ok {
		return
	}
	artifact, path, err := a.store.GetArtifact(r.PathValue("id"), r.PathValue("aid"))
	if err != nil {
		a.fail(w, err, "не прочитал артефакт")
		return
	}
	file, err := os.Open(path)
	if err != nil {
		writeError(w, http.StatusNotFound, "файл артефакта не найден")
		return
	}
	defer file.Close()
	mime := strings.TrimSpace(artifact.Mime)
	if mime == "" {
		mime = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Disposition", contentDisposition(artifact.Name, r.URL.Query().Get("inline") == "1"))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", artifact.Bytes))
	_, _ = file.WriteTo(w)
}

func (a *API) patchArtifact(w http.ResponseWriter, r *http.Request) {
	if !a.requireProjectWrite(w, r) {
		return
	}
	if _, ok := a.artifactProject(w, r); !ok {
		return
	}
	var body struct {
		Name   *string `json:"name"`
		Note   *string `json:"note"`
		Pinned *bool   `json:"pinned"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	artifact, err := a.store.UpdateArtifact(r.PathValue("id"), r.PathValue("aid"), body.Name, body.Note, body.Pinned)
	if err != nil {
		a.fail(w, err, "не обновил артефакт")
		return
	}
	writeJSON(w, http.StatusOK, artifact)
}

func (a *API) deleteArtifact(w http.ResponseWriter, r *http.Request) {
	if !a.requireProjectWrite(w, r) {
		return
	}
	if _, ok := a.artifactProject(w, r); !ok {
		return
	}
	if err := a.store.DeleteArtifact(r.PathValue("id"), r.PathValue("aid")); err != nil {
		a.fail(w, err, "не удалил артефакт")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *API) zipArtifacts(w http.ResponseWriter, r *http.Request) {
	project, ok := a.artifactProject(w, r)
	if !ok {
		return
	}
	var ids []string
	if raw := strings.TrimSpace(r.URL.Query().Get("ids")); raw != "" {
		ids = strings.Split(raw, ",")
	}
	name := project.Name + "-artifacts.zip"
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", contentDisposition(name, false))
	w.WriteHeader(http.StatusOK)
	if err := a.store.WriteArtifactZip(w, project.ID, ids); err != nil {
		// Заголовки уже отправлены: остаётся только оборвать поток.
		return
	}
}

func (a *API) getArtifactLimits(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, a.store.ArtifactLimits())
}

func (a *API) setArtifactLimits(w http.ResponseWriter, r *http.Request) {
	if !principalOf(r).IsOwner() {
		writeError(w, http.StatusForbidden, "настройка лимитов доступна только владельцу сервера")
		return
	}
	var body ArtifactLimits
	if !decodeBody(w, r, &body) {
		return
	}
	limits, err := a.store.SetArtifactLimits(body)
	if err != nil {
		a.fail(w, err, "не сохранил настройку лимитов")
		return
	}
	writeJSON(w, http.StatusOK, limits)
}

// contentDisposition кодирует имя по RFC 5987: кириллица и пробелы
// переживают скачивание во всех браузерах.
func contentDisposition(name string, inline bool) string {
	kind := "attachment"
	if inline {
		kind = "inline"
	}
	ascii := make([]rune, 0, len(name))
	for _, r := range name {
		if r < 128 && r != '"' && r != '\\' {
			ascii = append(ascii, r)
		} else {
			ascii = append(ascii, '_')
		}
	}
	return fmt.Sprintf("%s; filename=\"%s\"; filename*=UTF-8''%s", kind, string(ascii), url.PathEscape(name))
}

// artifactError сообщает, что ошибка относится к артефактам: fail раскладывает
// её в 413/409/507, не выдавая 500 на ожидаемый отказ.
func artifactError(err error) bool {
	return errors.Is(err, ErrArtifactTooLarge) || errors.Is(err, ErrArtifactLimit) || errors.Is(err, ErrArtifactNoSpace)
}
