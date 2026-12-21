package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func searchHits(t *testing.T, srv *httptest.Server, token, query string) []SearchHit {
	t.Helper()
	code, raw := do(t, srv, http.MethodGet, "/api/search?q="+url.QueryEscape(query), nil, token)
	if code != http.StatusOK {
		t.Fatalf("поиск %q: код %d %s", query, code, raw)
	}
	return decode[struct {
		Hits []SearchHit `json:"hits"`
	}](t, raw).Hits
}

func TestSearchFindsStoredPhraseAndHidesForeignProject(t *testing.T) {
	srv, _ := newAuthServer(t)
	code, raw := do(t, srv, http.MethodPost, "/api/projects", map[string]any{"name": "Сад"}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("проект: код %d %s", code, raw)
	}
	project := decode[Project](t, raw)

	code, raw = do(t, srv, http.MethodPost, "/api/sessions", map[string]any{
		"title": "Вклад", "projectId": project.ID,
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("сессия: код %d %s", code, raw)
	}
	session := decode[Session](t, raw)
	code, raw = do(t, srv, http.MethodPost, "/api/sessions/"+session.ID+"/messages", map[string]any{
		"role": "user", "content": "срок вклада заканчивается в марте",
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("сообщение: код %d %s", code, raw)
	}
	message := decode[Message](t, raw)

	code, raw = do(t, srv, http.MethodPost, "/api/sessions/"+session.ID+"/messages", map[string]any{
		"role": "assistant", "kind": "thought", "content": "скрытая мысль про вклад",
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("мысль: код %d %s", code, raw)
	}

	hits := searchHits(t, srv, "secret", "вклада")
	found := false
	for _, hit := range hits {
		if strings.Contains(hit.Snippet, "мысль") {
			t.Fatalf("мысль попала в поиск: %+v", hit)
		}
		if hit.SessionID == session.ID && hit.MessageID == message.ID {
			found = true
			if !strings.Contains(hit.Snippet, "вклада") {
				t.Fatalf("сниппет без фразы: %+v", hit)
			}
		}
	}
	if !found {
		t.Fatalf("фраза не найдена: %+v", hits)
	}

	annaAccess, annaToken := issueCode(t, srv, "Анна")
	anna := addPerson(t, srv, "Анна", annaAccess, "member", false)
	room := createRoom(t, srv, "secret", "chat", "Смена", "", []string{anna.ID})
	code, raw = do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
		"content": "маска ⟦клиент⟧ остаётся",
	}, annaToken)
	if code != http.StatusCreated {
		t.Fatalf("сообщение комнаты: код %d %s", code, raw)
	}
	roomHits := searchHits(t, srv, annaToken, "⟦клиент⟧")
	roomFound := false
	for _, hit := range roomHits {
		if hit.RoomID == room.ID && strings.Contains(hit.Snippet, "⟦клиент⟧") {
			roomFound = true
		}
		if strings.Contains(hit.Snippet, "секретное имя") {
			t.Fatalf("поиск подставил значение: %+v", hit)
		}
	}
	if !roomFound {
		t.Fatalf("сообщение комнаты не найдено: %+v", roomHits)
	}

	_, scopedToken := issueScoped(t, srv, "Узкий", []string{project.ID})
	foreign := searchHits(t, srv, scopedToken, "вклада")
	if len(foreign) == 0 {
		t.Fatalf("гость проекта должен видеть фразу своего проекта")
	}
	code, raw = do(t, srv, http.MethodPost, "/api/sessions", map[string]any{"title": "Корень"}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("корневая сессия: код %d %s", code, raw)
	}
	root := decode[Session](t, raw)
	code, raw = do(t, srv, http.MethodPost, "/api/sessions/"+root.ID+"/messages", map[string]any{
		"role": "user", "content": "корневая фраза про вклад",
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("корневое сообщение: код %d %s", code, raw)
	}
	for _, hit := range searchHits(t, srv, scopedToken, "корневая") {
		if hit.SessionID == root.ID {
			t.Fatalf("чужой корень попал в поиск: %+v", hit)
		}
	}
}