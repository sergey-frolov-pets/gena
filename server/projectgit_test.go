package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func createProject(t *testing.T, srv *httptest.Server, name string) Project {
	t.Helper()
	code, raw := do(t, srv, http.MethodPost, "/api/projects", map[string]any{"name": name}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("проект: код %d %s", code, raw)
	}
	return decode[Project](t, raw)
}

func saveGit(t *testing.T, srv *httptest.Server, token, projectID, path, content, base, message string) (int, []byte) {
	t.Helper()
	return do(t, srv, http.MethodPost, "/api/projects/"+projectID+"/git/file", map[string]any{
		"path": path, "content": content, "base": base, "message": message,
	}, token)
}

func TestProjectGitRevisionHistoryAndConflict(t *testing.T) {
	srv, _ := newAuthServer(t)
	annaAccess, annaToken := issueCode(t, srv, "Анна")
	anna := addPerson(t, srv, "Анна", annaAccess, "member", false)
	outsiderAccess, outsiderToken := issueCode(t, srv, "Чужой")
	addPerson(t, srv, "Чужой", outsiderAccess, "member", false)

	project := createProject(t, srv, "Сад")
	createRoom(t, srv, "secret", "project", "Сад", project.ID, []string{anna.ID})

	code, raw := saveGit(t, srv, "secret", project.ID, "notes/plan.txt", "первая", "", "черновик")
	if code != http.StatusCreated {
		t.Fatalf("первая доработка: код %d %s", code, raw)
	}
	first := decode[GitFile](t, raw)
	if first.Rev == "" || first.Content != "первая" {
		t.Fatalf("первая ревизия: %+v", first)
	}

	code, raw = saveGit(t, srv, annaToken, project.ID, "notes/plan.txt", "вторая", first.Rev, "правка Анны")
	if code != http.StatusCreated {
		t.Fatalf("вторая доработка: код %d %s", code, raw)
	}
	second := decode[GitFile](t, raw)

	code, raw = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git/file?path="+url.QueryEscape("notes/plan.txt"), nil, annaToken)
	if code != http.StatusOK {
		t.Fatalf("чтение: код %d %s", code, raw)
	}
	seen := decode[GitFile](t, raw)
	if seen.Content != "вторая" || seen.Rev != second.Rev {
		t.Fatalf("участник видит не новую ревизию: %+v", seen)
	}

	code, raw = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git/file?path="+url.QueryEscape("notes/plan.txt")+"&rev="+first.Rev, nil, annaToken)
	if code != http.StatusOK || decode[GitFile](t, raw).Content != "первая" {
		t.Fatalf("прошлая ревизия: код %d %s", code, raw)
	}

	code, raw = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git/history?path="+url.QueryEscape("notes/plan.txt"), nil, annaToken)
	if code != http.StatusOK {
		t.Fatalf("история: код %d %s", code, raw)
	}
	history := decode[struct {
		Items []GitRevision `json:"items"`
	}](t, raw)
	if len(history.Items) != 2 || history.Items[0].Message != "правка Анны" || history.Items[1].Author == "" {
		t.Fatalf("история: %+v", history.Items)
	}

	code, raw = saveGit(t, srv, "secret", project.ID, "notes/plan.txt", "поверх", first.Rev, "устаревшая база")
	if code != http.StatusConflict {
		t.Fatalf("устаревшее сохранение: код %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git/file?path="+url.QueryEscape("notes/plan.txt"), nil, "secret")
	if decode[GitFile](t, raw).Content != "вторая" {
		t.Fatalf("конфликт затёр чужую ревизию: %s", raw)
	}

	code, raw = do(t, srv, http.MethodPost, "/api/projects/"+project.ID+"/git/restore", map[string]any{
		"path": "notes/plan.txt", "rev": first.Rev, "base": second.Rev, "message": "вернуть черновик",
	}, annaToken)
	if code != http.StatusCreated || decode[GitFile](t, raw).Content != "первая" {
		t.Fatalf("возврат ревизии: код %d %s", code, raw)
	}

	code, _ = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git", nil, outsiderToken)
	if code != http.StatusNotFound {
		t.Fatalf("чужой участник места увидел репозиторий: код %d", code)
	}

	code, _ = saveGit(t, srv, "secret", project.ID, "../secret.txt", "нет", "", "обход")
	if code != http.StatusBadRequest {
		t.Fatalf("путь наружу: код %d", code)
	}
	code, _ = saveGit(t, srv, "secret", project.ID, "tokens.json", "нет", "", "справочник")
	if code != http.StatusBadRequest {
		t.Fatalf("справочник масок: код %d", code)
	}

	scopedAccess, scopedToken := issueScoped(t, srv, "Узкий", []string{project.ID})
	scoped := addPerson(t, srv, "Узкий", scopedAccess, "member", false)
	code, raw = do(t, srv, http.MethodGet, "/api/rooms", nil, "secret")
	if code != http.StatusOK {
		t.Fatalf("комнаты: код %d %s", code, raw)
	}
	var projectRoom PeopleRoom
	for _, room := range decode[[]PeopleRoom](t, raw) {
		if room.ProjectID == project.ID {
			projectRoom = room
		}
	}
	if projectRoom.ID == "" {
		t.Fatal("комната проекта не найдена")
	}
	code, raw = do(t, srv, http.MethodPost, "/api/rooms/"+projectRoom.ID+"/members", map[string]any{
		"personId": scoped.ID,
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("узкий участник: код %d %s", code, raw)
	}
	code, raw = do(t, srv, http.MethodGet, "/api/projects/"+project.ID+"/git/file?path="+url.QueryEscape("notes/plan.txt"), nil, scopedToken)
	if code != http.StatusOK {
		t.Fatalf("узкий гость читает свой проект: код %d %s", code, raw)
	}
	code, _ = saveGit(t, srv, scopedToken, project.ID, "notes/plan.txt", "нельзя", "", "без права записи")
	if code != http.StatusForbidden {
		t.Fatalf("сохранение без права записи: код %d", code)
	}
}
