package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func addPerson(t *testing.T, srv *httptest.Server, name, accessID, status string, canAddOwnModel bool) Person {
	t.Helper()
	code, raw := do(t, srv, http.MethodPost, "/api/people", map[string]any{
		"name":           name,
		"accessId":       accessID,
		"status":         status,
		"canAddOwnModel": canAddOwnModel,
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("человек %s: код %d %s", name, code, raw)
	}
	return decode[Person](t, raw)
}

func createRoom(t *testing.T, srv *httptest.Server, token, kind, title, projectID string, memberIDs []string) PeopleRoom {
	t.Helper()
	body := map[string]any{"kind": kind, "title": title, "memberIds": memberIDs}
	if projectID != "" {
		body["projectId"] = projectID
	}
	code, raw := do(t, srv, http.MethodPost, "/api/rooms", body, token)
	if code != http.StatusCreated {
		t.Fatalf("комната %s: код %d %s", kind, code, raw)
	}
	return decode[PeopleRoom](t, raw)
}

func roomMessages(t *testing.T, srv *httptest.Server, token, roomID string) []PersonMessage {
	t.Helper()
	code, raw := do(t, srv, http.MethodGet, "/api/rooms/"+roomID, nil, token)
	if code != http.StatusOK {
		t.Fatalf("чтение комнаты: код %d %s", code, raw)
	}
	return decode[struct {
		Messages []PersonMessage `json:"messages"`
	}](t, raw).Messages
}

func TestTwoDevicesSeePersonMessage(t *testing.T) {
	srv, _ := newAuthServer(t)
	annaID, anna := issueCode(t, srv, "Анна")
	person := addPerson(t, srv, "Анна", annaID, "member", false)
	room := createRoom(t, srv, "secret", "channel", "Смена", "", []string{person.ID})

	code, raw := do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
		"content": "смена началась",
	}, anna)
	if code != http.StatusCreated {
		t.Fatalf("сообщение Анны: код %d %s", code, raw)
	}
	saved := decode[PersonMessage](t, raw)
	if saved.AuthorName != "Анна" || saved.Content != "смена началась" {
		t.Fatalf("автор или текст: %+v", saved)
	}

	ownerSeen := roomMessages(t, srv, "secret", room.ID)
	guestSeen := roomMessages(t, srv, anna, room.ID)
	if len(ownerSeen) != 1 || ownerSeen[0].Content != "смена началась" {
		t.Fatalf("владелец не видит сообщение: %+v", ownerSeen)
	}
	if len(guestSeen) != 1 || guestSeen[0].AuthorID != person.ID {
		t.Fatalf("второе устройство не видит сообщение: %+v", guestSeen)
	}
}

func TestPersonRightsOnPlaceChannelProjectAndChat(t *testing.T) {
	srv, _ := newAuthServer(t)
	memberAccess, memberToken := issueCode(t, srv, "Участник")
	adminAccess, adminToken := issueCode(t, srv, "Админ")
	member := addPerson(t, srv, "Участник", memberAccess, "member", false)
	admin := addPerson(t, srv, "Админ", adminAccess, "admin", false)

	code, _ := do(t, srv, http.MethodPost, "/api/people", map[string]any{
		"name": "Лишний", "accessId": memberAccess, "status": "member",
	}, memberToken)
	if code != http.StatusForbidden {
		t.Fatalf("участник места добавил человека: код %d", code)
	}

	extraAccess, extraToken := issueCode(t, srv, "Поздний")
	late := addPersonAs(t, srv, adminToken, "Поздний", extraAccess, "member")
	if late.ID == "" {
		t.Fatal("админ места не добавил человека")
	}

	for _, kind := range []string{"channel", "project", "chat"} {
		projectID := ""
		if kind == "project" {
			status, raw := do(t, srv, http.MethodPost, "/api/projects", map[string]any{"name": "Проект " + kind}, "secret")
			if status != http.StatusCreated {
				t.Fatalf("проект: код %d %s", status, raw)
			}
			projectID = decode[Project](t, raw).ID
		}
		room := createRoom(t, srv, "secret", kind, kind, projectID, []string{member.ID, admin.ID})

		code, _ = do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/members", map[string]any{
			"personId": late.ID,
		}, memberToken)
		if code != http.StatusForbidden {
			t.Fatalf("%s: участник добавил человека, код %d", kind, code)
		}

		code, raw := do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/members", map[string]any{
			"personId": late.ID,
		}, adminToken)
		if code != http.StatusCreated {
			t.Fatalf("%s: админ не добавил человека, код %d %s", kind, code, raw)
		}

		code, raw = do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
			"content": "текст " + kind,
		}, memberToken)
		if code != http.StatusCreated {
			t.Fatalf("%s: участник не написал, код %d %s", kind, code, raw)
		}
		seen := roomMessages(t, srv, extraToken, room.ID)
		if len(seen) != 1 || seen[0].Content != "текст "+kind || seen[0].AuthorName != "Участник" {
			t.Fatalf("%s: второй участник не видит автора, %+v", kind, seen)
		}

		code, _ = do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/models", map[string]any{
			"memberId": "model-1", "name": "Своя",
		}, memberToken)
		if code != http.StatusForbidden {
			t.Fatalf("%s: участник без права добавил модель, код %d", kind, code)
		}
	}
}

func addPersonAs(t *testing.T, srv *httptest.Server, token, name, accessID, status string) Person {
	t.Helper()
	code, raw := do(t, srv, http.MethodPost, "/api/people", map[string]any{
		"name": name, "accessId": accessID, "status": status,
	}, token)
	if code != http.StatusCreated {
		t.Fatalf("человек от админа: код %d %s", code, raw)
	}
	return decode[Person](t, raw)
}

func TestMemberAddsOwnModelWhenAllowed(t *testing.T) {
	srv, _ := newAuthServer(t)
	accessID, token := issueCode(t, srv, "С моделью")
	person := addPerson(t, srv, "С моделью", accessID, "member", true)
	room := createRoom(t, srv, "secret", "channel", "Канал", "", []string{person.ID})

	code, raw := do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/models", map[string]any{
		"memberId": "model-own", "name": "Своя", "sealedKey": "enc:v1:secret",
	}, token)
	if code != http.StatusBadRequest {
		t.Fatalf("ключ модели принят: код %d %s", code, raw)
	}

	code, raw = do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/models", map[string]any{
		"memberId": "model-own", "name": "Своя",
	}, token)
	if code != http.StatusCreated {
		t.Fatalf("своя модель: код %d %s", code, raw)
	}
}

func TestOutsiderDoesNotSeeRoom(t *testing.T) {
	srv, _ := newAuthServer(t)
	annaID, anna := issueCode(t, srv, "Анна")
	bobID, bob := issueCode(t, srv, "Боб")
	person := addPerson(t, srv, "Анна", annaID, "member", false)
	addPerson(t, srv, "Боб", bobID, "member", false)
	room := createRoom(t, srv, "secret", "dm", "Анна", "", []string{person.ID})

	code, _ := do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
		"content": "лично",
	}, anna)
	if code != http.StatusCreated {
		t.Fatalf("личное сообщение: код %d", code)
	}
	code, _ = do(t, srv, http.MethodGet, "/api/rooms/"+room.ID, nil, bob)
	if code != http.StatusNotFound {
		t.Fatalf("чужой личный чат открыт: код %d", code)
	}
}

func TestGuestWithoutPersonCannotOpenRooms(t *testing.T) {
	srv, _ := newAuthServer(t)
	_, guest := issueCode(t, srv, "Без записи")
	code, _ := do(t, srv, http.MethodGet, "/api/rooms", nil, guest)
	if code != http.StatusForbidden {
		t.Fatalf("гость без человека: код %d", code)
	}
}

func TestPeopleSurviveReload(t *testing.T) {
	srv, _, dir := newAuthServerDir(t)
	annaID, anna := issueCode(t, srv, "Анна")
	person := addPerson(t, srv, "Анна", annaID, "member", false)
	room := createRoom(t, srv, "secret", "chat", "Чат", "", []string{person.ID})
	code, raw := do(t, srv, http.MethodPost, "/api/rooms/"+room.ID+"/messages", map[string]any{
		"content": "после перезапуска",
	}, anna)
	if code != http.StatusCreated {
		t.Fatalf("сообщение: код %d %s", code, raw)
	}

	reloaded, err := NewPeopleStore(dir)
	if err != nil {
		t.Fatalf("повторное чтение: %v", err)
	}
	messages := reloaded.Messages(room.ID)
	if len(messages) != 1 || messages[0].Content != "после перезапуска" {
		t.Fatalf("после перезапуска: %+v", messages)
	}
	if _, err := filepath.Abs(dir); err != nil {
		t.Fatal(err)
	}
}

func TestScopedGuestDoesNotSeeRootChannel(t *testing.T) {
	srv, _ := newAuthServer(t)
	status, raw := do(t, srv, http.MethodPost, "/api/projects", map[string]any{"name": "Альфа"}, "secret")
	if status != http.StatusCreated {
		t.Fatalf("проект: код %d %s", status, raw)
	}
	project := decode[Project](t, raw)
	accessID, token := issueScoped(t, srv, "Только Альфа", []string{project.ID})
	person := addPerson(t, srv, "Гость Альфы", accessID, "member", false)
	room := createRoom(t, srv, "secret", "channel", "Корень", "", []string{person.ID})
	code, _ := do(t, srv, http.MethodGet, "/api/rooms/"+room.ID, nil, token)
	if code != http.StatusNotFound {
		t.Fatalf("канал без проекта виден ограниченному гостю: код %d", code)
	}
}

func TestOwnerDeletesRoomAndMemberCannot(t *testing.T) {
	srv, _ := newAuthServer(t)
	annaAccess, annaToken := issueCode(t, srv, "Анна")
	anna := addPerson(t, srv, "Анна", annaAccess, "member", false)
	room := createRoom(t, srv, "secret", "channel", "Смена", "", []string{anna.ID})

	code, _ := do(t, srv, http.MethodDelete, "/api/rooms/"+room.ID, nil, annaToken)
	if code != http.StatusForbidden {
		t.Fatalf("участник удалил канал: код %d", code)
	}

	code, raw := do(t, srv, http.MethodDelete, "/api/rooms/"+room.ID, nil, "secret")
	if code != http.StatusOK {
		t.Fatalf("владелец не удалил канал: код %d %s", code, raw)
	}
	code, _ = do(t, srv, http.MethodGet, "/api/rooms/"+room.ID, nil, "secret")
	if code != http.StatusNotFound {
		t.Fatalf("удалённый канал ещё читается: код %d", code)
	}
}

func TestRoomLimitsAndMemberDM(t *testing.T) {
	srv, _ := newAuthServer(t)
	annaAccess, annaToken := issueCode(t, srv, "Анна")
	anna := addPerson(t, srv, "Анна", annaAccess, "member", true)
	room := createRoom(t, srv, "secret", "channel", "Смена", "", []string{anna.ID})

	code, raw := do(t, srv, http.MethodPatch, "/api/rooms/"+room.ID, map[string]any{
		"engage":    []map[string]any{{"memberId": "agent-1", "limitTokens": 1200}},
		"capTokens": 4000,
		"capMoney":  2.5,
	}, "secret")
	if code != http.StatusOK {
		t.Fatalf("потолок канала: код %d %s", code, raw)
	}
	updated := decode[PeopleRoom](t, raw)
	if updated.CapTokens != 4000 || len(updated.Engage) != 1 || updated.Engage[0].MemberID != "agent-1" {
		t.Fatalf("канал не сохранил перечень: %+v", updated)
	}

	code, _ = do(t, srv, http.MethodPatch, "/api/rooms/"+room.ID, map[string]any{
		"engage": []map[string]any{},
	}, annaToken)
	if code != http.StatusForbidden {
		t.Fatalf("участник сменил перечень: код %d", code)
	}

	code, raw = do(t, srv, http.MethodPost, "/api/rooms", map[string]any{
		"kind": "dm", "title": "Анна", "memberIds": []string{anna.ID},
	}, "secret")
	if code != http.StatusCreated {
		t.Fatalf("личный чат владельца: код %d %s", code, raw)
	}
	dm := decode[PeopleRoom](t, raw)
	code, raw = do(t, srv, http.MethodPost, "/api/rooms", map[string]any{
		"kind": "dm", "title": "Владелец", "memberIds": []string{"person:owner"},
	}, annaToken)
	if code != http.StatusOK {
		t.Fatalf("повторный личный чат: код %d %s", code, raw)
	}
	again := decode[PeopleRoom](t, raw)
	if again.ID != dm.ID {
		t.Fatalf("личный чат создан заново: %s и %s", dm.ID, again.ID)
	}
}
