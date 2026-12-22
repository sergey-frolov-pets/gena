package main

import (
	"errors"
	"net/http"
	"strings"
)

func (a *API) peopleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/people", a.listPeople)
	mux.HandleFunc("POST /api/people", a.createPerson)
	mux.HandleFunc("PATCH /api/people/{id}", a.patchPerson)
	mux.HandleFunc("GET /api/rooms", a.listPeopleRooms)
	mux.HandleFunc("POST /api/rooms", a.createPeopleRoom)
	mux.HandleFunc("GET /api/rooms/{id}", a.getPeopleRoom)
	mux.HandleFunc("POST /api/rooms/{id}/members", a.addPeopleRoomMember)
	mux.HandleFunc("POST /api/rooms/{id}/messages", a.postPeopleMessage)
	mux.HandleFunc("POST /api/rooms/{id}/models", a.addPeopleRoomModel)
	mux.HandleFunc("PATCH /api/rooms/{id}", a.patchPeopleRoom)
	mux.HandleFunc("DELETE /api/rooms/{id}", a.deletePeopleRoom)
	mux.HandleFunc("PATCH /api/rooms/{id}/members/{personId}", a.patchPeopleRoomMember)
}

func (a *API) peopleReady(w http.ResponseWriter) bool {
	if a.people != nil {
		return true
	}
	writeError(w, http.StatusServiceUnavailable, "люди на этом сервере не подключены")
	return false
}

// peopleActor — человек, от имени которого пришёл запрос.
// Гость без записи человека в состав места не входит.
func (a *API) peopleActor(w http.ResponseWriter, r *http.Request) (Person, bool) {
	if !a.peopleReady(w) {
		return Person{}, false
	}
	principal := principalOf(r)
	if principal.IsOwner() {
		return a.people.Owner(), true
	}
	person, ok := a.people.ByAccess(principal.AccessID)
	if !ok {
		writeError(w, http.StatusForbidden, "этот код доступа не привязан к человеку места")
		return Person{}, false
	}
	return person, true
}

func (a *API) listPeople(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.peopleActor(w, r); !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.people.ListPeople())
}

func (a *API) createPerson(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.peopleActor(w, r)
	if !ok {
		return
	}
	if !placeManages(actor) {
		writeError(w, http.StatusForbidden, "людей добавляет владелец или админ места")
		return
	}
	var body struct {
		Name           string `json:"name"`
		AccessID       string `json:"accessId"`
		Status         string `json:"status"`
		CanAddOwnModel bool   `json:"canAddOwnModel"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if body.Status == "" {
		body.Status = "member"
	}
	if a.access != nil {
		if _, found := a.access.ByID(body.AccessID); !found {
			writeError(w, http.StatusBadRequest, "код доступа не найден")
			return
		}
	}
	person, err := a.people.AddPerson(body.Name, body.AccessID, body.Status, body.CanAddOwnModel)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, person)
}

func (a *API) patchPerson(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.peopleActor(w, r)
	if !ok {
		return
	}
	if !placeManages(actor) {
		writeError(w, http.StatusForbidden, "состав места меняет владелец или админ")
		return
	}
	var body struct {
		Name           string `json:"name"`
		Status         string `json:"status"`
		CanAddOwnModel *bool  `json:"canAddOwnModel"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	person, err := a.people.PatchPerson(r.PathValue("id"), body.Name, body.Status, body.CanAddOwnModel)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusOK, person)
}

func (a *API) roomVisible(person Person, room PeopleRoom, principal Principal) bool {
	if room.ProjectID != "" && !principal.CanSeeProject(room.ProjectID) {
		return false
	}
	// Канал и чат без проекта закрыты гостю с областью проектов:
	// иначе ограничение обходится новой комнатой в корне.
	if room.ProjectID == "" && !principal.SeesAllProjects() {
		return false
	}
	if placeManages(person) {
		return true
	}
	_, member := a.people.Member(room.ID, person.ID)
	return member
}

func (a *API) listPeopleRooms(w http.ResponseWriter, r *http.Request) {
	person, ok := a.peopleActor(w, r)
	if !ok {
		return
	}
	principal := principalOf(r)
	out := make([]PeopleRoom, 0)
	for _, room := range a.people.ListRooms() {
		if a.roomVisible(person, room, principal) {
			out = append(out, room)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *API) createPeopleRoom(w http.ResponseWriter, r *http.Request) {
	person, ok := a.peopleActor(w, r)
	if !ok {
		return
	}
	var body struct {
		Kind      string   `json:"kind"`
		Title     string   `json:"title"`
		ProjectID string   `json:"projectId"`
		MemberIDs []string `json:"memberIds"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if body.Kind == "dm" {
		other := ""
		for _, id := range body.MemberIDs {
			id = strings.TrimSpace(id)
			if id != "" && id != person.ID {
				other = id
				break
			}
		}
		if other == "" {
			writeError(w, http.StatusBadRequest, "личный чат — ровно два человека")
			return
		}
		if existing, found := a.people.FindDM(person.ID, other); found {
			writeJSON(w, http.StatusOK, existing)
			return
		}
		body.MemberIDs = []string{other}
	} else if !placeManages(person) {
		writeError(w, http.StatusForbidden, "комнату создаёт владелец или админ места")
		return
	}
	if body.Kind == "project" {
		if a.store == nil {
			writeError(w, http.StatusBadRequest, "проект не найден")
			return
		}
		if _, err := a.store.GetProject(body.ProjectID); err != nil {
			writeError(w, http.StatusBadRequest, "проект не найден")
			return
		}
	}
	room, err := a.people.CreateRoom(body.Kind, body.Title, body.ProjectID, person.ID, body.MemberIDs)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, room)
}

func (a *API) visibleRoom(w http.ResponseWriter, r *http.Request) (Person, PeopleRoom, bool) {
	person, ok := a.peopleActor(w, r)
	if !ok {
		return Person{}, PeopleRoom{}, false
	}
	room, found := a.people.GetRoom(r.PathValue("id"))
	if !found || !a.roomVisible(person, room, principalOf(r)) {
		writeError(w, http.StatusNotFound, "не найдено")
		return Person{}, PeopleRoom{}, false
	}
	return person, room, true
}

func (a *API) getPeopleRoom(w http.ResponseWriter, r *http.Request) {
	_, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"room":     room,
		"members":  a.people.ListMembers(room.ID),
		"messages": a.people.Messages(room.ID),
	})
}

func (a *API) canManageRoom(person Person, room PeopleRoom) bool {
	if placeManages(person) {
		return true
	}
	member, ok := a.people.Member(room.ID, person.ID)
	return ok && (member.Status == "owner" || member.Status == "admin")
}

func (a *API) addPeopleRoomMember(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if !a.canManageRoom(person, room) {
		writeError(w, http.StatusForbidden, "человека в комнату добавляет владелец или админ")
		return
	}
	var body struct {
		PersonID string `json:"personId"`
		Status   string `json:"status"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	member, err := a.people.AddRoomMember(room.ID, body.PersonID, body.Status)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, member)
}

func (a *API) postPeopleMessage(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if _, member := a.people.Member(room.ID, person.ID); !member && !placeManages(person) {
		writeError(w, http.StatusForbidden, "писать в комнату может её участник")
		return
	}
	var body struct {
		Content string `json:"content"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	message, err := a.people.AppendMessage(room.ID, person, body.Content)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, message)
}

func (a *API) canAddRoomModel(person Person, room PeopleRoom) bool {
	if placeManages(person) || person.CanAddOwnModel {
		return true
	}
	member, ok := a.people.Member(room.ID, person.ID)
	return ok && member.CanAddOwnModel
}

func (a *API) patchPeopleRoom(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if !a.canManageRoom(person, room) {
		writeError(w, http.StatusForbidden, "перечень комнаты меняет владелец или админ")
		return
	}
	var body struct {
		Engage    []RoomEngage `json:"engage"`
		CapTokens float64      `json:"capTokens"`
		CapMoney  float64      `json:"capMoney"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	updated, err := a.people.PatchRoomLimits(room.ID, body.Engage, body.CapTokens, body.CapMoney)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *API) deletePeopleRoom(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if !a.canManageRoom(person, room) {
		writeError(w, http.StatusForbidden, "комнату удаляет владелец или админ")
		return
	}
	if err := a.people.DeleteRoom(room.ID); err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (a *API) patchPeopleRoomMember(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if !a.canManageRoom(person, room) {
		writeError(w, http.StatusForbidden, "роль меняет владелец или админ")
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	member, err := a.people.PatchMemberRole(room.ID, r.PathValue("personId"), body.Role)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusOK, member)
}

func (a *API) addPeopleRoomModel(w http.ResponseWriter, r *http.Request) {
	person, room, ok := a.visibleRoom(w, r)
	if !ok {
		return
	}
	if _, member := a.people.Member(room.ID, person.ID); !member && !placeManages(person) {
		writeError(w, http.StatusNotFound, "не найдено")
		return
	}
	if !a.canAddRoomModel(person, room) {
		writeError(w, http.StatusForbidden, "свою модель добавляет участник с этим правом")
		return
	}
	var body struct {
		MemberID  string `json:"memberId"`
		Name      string `json:"name"`
		Address   string `json:"address"`
		SealedKey string `json:"sealedKey"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Address) != "" || strings.TrimSpace(body.SealedKey) != "" {
		writeError(w, http.StatusBadRequest, "адрес и ключ модели на сервер не отправляются")
		return
	}
	model, err := a.people.AddModel(room.ID, body.MemberID, body.Name, person.ID)
	if err != nil {
		a.failPeople(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, model)
}

func (a *API) failPeople(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "не найдено")
	case errors.Is(err, ErrPeopleForbidden):
		writeError(w, http.StatusForbidden, "нет прав на это действие")
	case errors.Is(err, ErrPeopleExists):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, ErrTooManyPeople), errors.Is(err, ErrTooManyRooms):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, ErrMessageTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "сообщение больше допустимого размера")
	case errors.Is(err, ErrSessionTooLarge):
		writeError(w, http.StatusConflict, "комната переполнена")
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
