package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Хелперы для тестов сообщений: правка и удаление отдельной реплики — единственные
// ручки, которые до этого плана не были покрыты вовсе (deleteMessage — 0 %).

func appendMsg(t *testing.T, srv *httptest.Server, token, sessionID, content string) Message {
	t.Helper()
	status, raw := do(t, srv, http.MethodPost, "/api/sessions/"+sessionID+"/messages",
		map[string]any{"role": "user", "content": content}, token)
	if status != http.StatusCreated {
		t.Fatalf("сообщение: код %d %s", status, raw)
	}
	return decode[Message](t, raw)
}

// errorText достаёт текст ошибки из единого формата {"error": "..."}.
// Если ключа нет — тест падает: значит ручка ответила мимо формата.
func errorText(t *testing.T, raw []byte) string {
	t.Helper()
	out := decode[struct {
		Error string `json:"error"`
	}](t, raw)
	if out.Error == "" {
		t.Fatalf("ответ без поля error: %s", raw)
	}
	return out.Error
}

func sessionMessages(t *testing.T, srv *httptest.Server, token, sessionID string) []Message {
	t.Helper()
	status, raw := do(t, srv, http.MethodGet, "/api/sessions/"+sessionID, nil, token)
	if status != http.StatusOK {
		t.Fatalf("чтение сессии: код %d %s", status, raw)
	}
	return decode[struct {
		Messages []Message `json:"messages"`
	}](t, raw).Messages
}

func TestDeleteMessage(t *testing.T) {
	srv, _ := newAuthServer(t)
	sess := sessionIn(t, srv, "")
	keep := appendMsg(t, srv, "secret", sess.ID, "остаётся")
	drop := appendMsg(t, srv, "secret", sess.ID, "удалить меня")

	status, raw := do(t, srv, http.MethodDelete,
		"/api/sessions/"+sess.ID+"/messages/"+drop.ID, nil, "secret")
	if status != http.StatusOK {
		t.Fatalf("удаление: код %d %s", status, raw)
	}

	left := sessionMessages(t, srv, "secret", sess.ID)
	if len(left) != 1 || left[0].ID != keep.ID {
		t.Fatalf("после удаления осталось: %+v", left)
	}

	// Повторное удаление — уже нечего удалять.
	status, raw = do(t, srv, http.MethodDelete,
		"/api/sessions/"+sess.ID+"/messages/"+drop.ID, nil, "secret")
	if status != http.StatusNotFound {
		t.Fatalf("повторное удаление: код %d %s", status, raw)
	}
	if text := errorText(t, raw); text != "не найдено" {
		t.Fatalf("текст ошибки: %q", text)
	}

	// Чужой диалог — 404, не раскрываем существование.
	status, _ = do(t, srv, http.MethodDelete,
		"/api/sessions/нет-такой/messages/"+keep.ID, nil, "secret")
	if status != http.StatusNotFound {
		t.Fatalf("несуществующая сессия: код %d", status)
	}
}

func TestMessageEditAndDeleteRequireManageRight(t *testing.T) {
	srv, _ := newAuthServer(t)
	project := makeProject(t, srv, "Альфа")
	sess := sessionIn(t, srv, project.ID)
	msg := appendMsg(t, srv, "secret", sess.ID, "текст владельца")

	// Наблюдатель: диалог в его проекте, режим продолжения — только смотреть.
	status, raw := do(t, srv, http.MethodPatch, "/api/sessions/"+sess.ID,
		map[string]any{"continuation": ContinuationView}, "secret")
	if status != http.StatusOK {
		t.Fatalf("режим продолжения: код %d %s", status, raw)
	}
	_, guest := issueScoped(t, srv, "Гость Альфы", []string{project.ID})

	path := "/api/sessions/" + sess.ID + "/messages/" + msg.ID
	for _, method := range []string{http.MethodPatch, http.MethodDelete} {
		var body any
		if method == http.MethodPatch {
			body = map[string]any{"content": "подмена"}
		}
		status, raw = do(t, srv, method, path, body, guest)
		if status != http.StatusForbidden {
			t.Fatalf("%s наблюдателем: код %d %s", method, status, raw)
		}
		if text := errorText(t, raw); text != "нет прав на это действие в сессии" {
			t.Fatalf("%s: текст ошибки %q", method, text)
		}
	}

	if left := sessionMessages(t, srv, "secret", sess.ID); len(left) != 1 || left[0].Content != "текст владельца" {
		t.Fatalf("сообщение изменилось после отказов: %+v", left)
	}
}

func TestPatchMessage(t *testing.T) {
	srv, _ := newAuthServer(t)
	sess := sessionIn(t, srv, "")
	msg := appendMsg(t, srv, "secret", sess.ID, "черновик")

	status, raw := do(t, srv, http.MethodPatch,
		"/api/sessions/"+sess.ID+"/messages/"+msg.ID,
		map[string]any{"content": "готовый текст"}, "secret")
	if status != http.StatusOK {
		t.Fatalf("правка: код %d %s", status, raw)
	}
	if got := decode[Message](t, raw); got.Content != "готовый текст" || got.ID != msg.ID {
		t.Fatalf("правка вернула: %+v", got)
	}

	left := sessionMessages(t, srv, "secret", sess.ID)
	if len(left) != 1 || left[0].Content != "готовый текст" {
		t.Fatalf("после правки: %+v", left)
	}

	// Нет такого сообщения.
	status, raw = do(t, srv, http.MethodPatch,
		"/api/sessions/"+sess.ID+"/messages/нет-такого",
		map[string]any{"content": "x"}, "secret")
	if status != http.StatusNotFound {
		t.Fatalf("правка несуществующего: код %d %s", status, raw)
	}
	if text := errorText(t, raw); text != "не найдено" {
		t.Fatalf("текст ошибки: %q", text)
	}
}

func TestMessageSizeLimitThroughAPI(t *testing.T) {
	srv, _ := newAuthServer(t)
	sess := sessionIn(t, srv, "")
	big := strings.Repeat("я", int(maxMessageBytes)+1024)

	status, raw := do(t, srv, http.MethodPost, "/api/sessions/"+sess.ID+"/messages",
		map[string]any{"role": "user", "content": big}, "secret")
	if status != http.StatusRequestEntityTooLarge {
		t.Fatalf("большое сообщение: код %d", status)
	}
	if text := errorText(t, raw); !strings.Contains(text, "сократите") {
		t.Fatalf("текст ошибки: %q", text)
	}

	// Та же проверка на правке: раздуть короткое сообщение тоже нельзя.
	msg := appendMsg(t, srv, "secret", sess.ID, "коротко")
	status, raw = do(t, srv, http.MethodPatch,
		"/api/sessions/"+sess.ID+"/messages/"+msg.ID,
		map[string]any{"content": big}, "secret")
	if status != http.StatusRequestEntityTooLarge {
		t.Fatalf("правка на большое: код %d %s", status, raw)
	}
}

func TestDecodeBodyRejectsBadAndOversizedJSON(t *testing.T) {
	srv, _ := newAuthServer(t)
	sess := sessionIn(t, srv, "")

	post := func(body string) (int, []byte) {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost,
			srv.URL+"/api/sessions/"+sess.ID+"/messages", strings.NewReader(body))
		if err != nil {
			t.Fatalf("запрос: %v", err)
		}
		req.Header.Set("Authorization", "Bearer secret")
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatalf("отправка: %v", err)
		}
		defer resp.Body.Close()
		buf := new(bytes.Buffer)
		_, _ = buf.ReadFrom(resp.Body)
		return resp.StatusCode, buf.Bytes()
	}

	// Битый JSON — понятная ошибка в едином формате.
	status, raw := post(`{"role": "user", `)
	if status != http.StatusBadRequest {
		t.Fatalf("битый JSON: код %d %s", status, raw)
	}
	if text := errorText(t, raw); !strings.Contains(text, "не разобрал JSON") {
		t.Fatalf("текст ошибки: %q", text)
	}

	// Тело больше 16 МБ отсекается до разбора: сервер не держит его в памяти.
	huge := `{"role":"user","content":"` + strings.Repeat("a", 17<<20) + `"}`
	status, raw = post(huge)
	if status != http.StatusBadRequest {
		t.Fatalf("гигантское тело: код %d", status)
	}
	if text := errorText(t, raw); !strings.Contains(text, "не разобрал JSON") {
		t.Fatalf("текст ошибки: %q", text)
	}
}
