package main

// Люди серверного места, комнаты и сообщения человека.
//
// Старые диалоги и гостевой доступ не меняются. Комната людей видна
// участнику этой комнаты. Сообщение хранит автора и текст как есть:
// сервер не подставляет секреты и не зовёт модель.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	peopleFileName  = "people.json"
	ownerPersonID   = "person:owner"
	ownerPersonName = "Владелец"
	maxPeople       = 200
	maxPeopleRooms  = 500
	maxPersonName   = 80
	maxRoomTitle    = 120
	maxRoomModels   = 50
)

var (
	ErrPeopleForbidden = errors.New("нет прав на это действие")
	ErrPeopleExists    = errors.New("этот код доступа уже привязан к человеку")
	ErrTooManyPeople   = errors.New("достигнут предел числа людей")
	ErrTooManyRooms    = errors.New("достигнут предел числа комнат")
)

// Person — человек серверного места. AccessID пуст только у владельца сервера.
type Person struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	AccessID       string `json:"accessId,omitempty"`
	Status         string `json:"status"`
	CanAddOwnModel bool   `json:"canAddOwnModel,omitempty"`
	CreatedAt      int64  `json:"createdAt"`
}

// RoomEngage — модель или агент, которых можно звать, и их личный потолок.
type RoomEngage struct {
	MemberID    string  `json:"memberId"`
	LimitTokens float64 `json:"limitTokens,omitempty"`
	LimitMoney  float64 `json:"limitMoney,omitempty"`
}

// PeopleRoom — комната, в которой пишут люди: чат, проект, канал или личный чат.
type PeopleRoom struct {
	ID        string       `json:"id"`
	Kind      string       `json:"kind"`
	Title     string       `json:"title"`
	ProjectID string       `json:"projectId,omitempty"`
	CreatedBy string       `json:"createdBy"`
	CreatedAt int64        `json:"createdAt"`
	UpdatedAt int64        `json:"updatedAt"`
	Models    []RoomModel  `json:"models,omitempty"`
	Engage    []RoomEngage `json:"engage,omitempty"`
	CapTokens float64      `json:"capTokens,omitempty"`
	CapMoney  float64      `json:"capMoney,omitempty"`
}

// RoomModel — модель или агент, которого участник добавил в комнату.
// Ключ и адрес сюда не попадают.
type RoomModel struct {
	MemberID string `json:"memberId"`
	Name     string `json:"name"`
	AddedBy  string `json:"addedBy"`
}

// RoomMember — статус человека в комнате.
type RoomMember struct {
	RoomID         string `json:"roomId"`
	PersonID       string `json:"personId"`
	Status         string `json:"status"`
	Role           string `json:"role,omitempty"`
	CanAddOwnModel bool   `json:"canAddOwnModel,omitempty"`
}

// PersonMessage — сообщение человека. AuthorID ставит сервер.
type PersonMessage struct {
	ID         string `json:"id"`
	RoomID     string `json:"roomId"`
	AuthorID   string `json:"authorId"`
	AuthorName string `json:"authorName"`
	Content    string `json:"content"`
	CreatedAt  int64  `json:"createdAt"`
}

type peopleFile struct {
	People   []Person        `json:"people"`
	Rooms    []PeopleRoom    `json:"rooms"`
	Members  []RoomMember    `json:"members"`
	Messages []PersonMessage `json:"messages"`
}

// PeopleStore — люди, комнаты и сообщения в памяти и в people.json.
type PeopleStore struct {
	path     string
	mu       sync.RWMutex
	people   map[string]*Person
	rooms    map[string]*PeopleRoom
	members  map[string]*RoomMember
	messages map[string][]PersonMessage
}

func NewPeopleStore(dir string) (*PeopleStore, error) {
	store := &PeopleStore{
		path:     filepath.Join(dir, peopleFileName),
		people:   map[string]*Person{},
		rooms:    map[string]*PeopleRoom{},
		members:  map[string]*RoomMember{},
		messages: map[string][]PersonMessage{},
	}
	raw, err := os.ReadFile(store.path)
	if errors.Is(err, os.ErrNotExist) {
		store.people[ownerPersonID] = ownerPerson(time.Now().UnixMilli())
		if err := store.saveLocked(); err != nil {
			return nil, err
		}
		return store, nil
	}
	if err != nil {
		return nil, fmt.Errorf("люди: %w", err)
	}
	var file peopleFile
	if err := json.Unmarshal(raw, &file); err != nil {
		return nil, fmt.Errorf("люди %s: %w", store.path, err)
	}
	for i := range file.People {
		person := file.People[i]
		if strings.TrimSpace(person.ID) == "" {
			continue
		}
		copyPerson := person
		store.people[person.ID] = &copyPerson
	}
	if _, ok := store.people[ownerPersonID]; !ok {
		store.people[ownerPersonID] = ownerPerson(time.Now().UnixMilli())
	}
	for i := range file.Rooms {
		room := file.Rooms[i]
		if strings.TrimSpace(room.ID) == "" {
			continue
		}
		copyRoom := room
		store.rooms[room.ID] = &copyRoom
	}
	for i := range file.Members {
		member := file.Members[i]
		if member.RoomID == "" || member.PersonID == "" {
			continue
		}
		copyMember := member
		store.members[memberKey(member.RoomID, member.PersonID)] = &copyMember
	}
	for _, message := range file.Messages {
		if message.RoomID == "" || message.ID == "" {
			continue
		}
		store.messages[message.RoomID] = append(store.messages[message.RoomID], message)
	}
	return store, nil
}

func ownerPerson(now int64) *Person {
	return &Person{
		ID:             ownerPersonID,
		Name:           ownerPersonName,
		Status:         "owner",
		CanAddOwnModel: true,
		CreatedAt:      now,
	}
}

func memberKey(roomID, personID string) string {
	return roomID + ":" + personID
}

func cleanPersonName(name string) string {
	name = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(name, "\r", " "), "\n", " "))
	if utf8.RuneCountInString(name) > maxPersonName {
		name = string([]rune(name)[:maxPersonName])
	}
	return name
}

func cleanRoomTitle(title string) string {
	title = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(title, "\r", " "), "\n", " "))
	if title == "" {
		return "Комната"
	}
	if utf8.RuneCountInString(title) > maxRoomTitle {
		title = string([]rune(title)[:maxRoomTitle])
	}
	return title
}

func validPersonStatus(status string) bool {
	return status == "admin" || status == "member"
}

func validRoomKind(kind string) bool {
	return kind == "chat" || kind == "project" || kind == "channel" || kind == "dm"
}

func validRoomRole(role string) bool {
	return role == "" || role == "code" || role == "autonomous"
}

func cleanEngage(engage []RoomEngage) []RoomEngage {
	out := make([]RoomEngage, 0, len(engage))
	seen := map[string]bool{}
	for _, item := range engage {
		id := strings.TrimSpace(item.MemberID)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		next := RoomEngage{MemberID: id}
		if item.LimitTokens > 0 {
			next.LimitTokens = item.LimitTokens
		}
		if item.LimitMoney > 0 {
			next.LimitMoney = item.LimitMoney
		}
		out = append(out, next)
	}
	return out
}

func placeManages(person Person) bool {
	return person.Status == "owner" || person.Status == "admin"
}

func (s *PeopleStore) saveLocked() error {
	file := peopleFile{
		People:   make([]Person, 0, len(s.people)),
		Rooms:    make([]PeopleRoom, 0, len(s.rooms)),
		Members:  make([]RoomMember, 0, len(s.members)),
		Messages: make([]PersonMessage, 0),
	}
	for _, person := range s.people {
		file.People = append(file.People, *person)
	}
	for _, room := range s.rooms {
		file.Rooms = append(file.Rooms, *room)
	}
	for _, member := range s.members {
		file.Members = append(file.Members, *member)
	}
	for _, list := range s.messages {
		file.Messages = append(file.Messages, list...)
	}
	raw, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("запись %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return fmt.Errorf("переименование %s: %w", s.path, err)
	}
	return nil
}

func (s *PeopleStore) Owner() Person {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return *s.people[ownerPersonID]
}

func (s *PeopleStore) ByAccess(accessID string) (Person, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, person := range s.people {
		if person.AccessID != "" && person.AccessID == accessID {
			return *person, true
		}
	}
	return Person{}, false
}

func (s *PeopleStore) GetPerson(id string) (Person, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	person, ok := s.people[id]
	if !ok {
		return Person{}, false
	}
	return *person, true
}

func (s *PeopleStore) ListPeople() []Person {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Person, 0, len(s.people))
	for _, person := range s.people {
		out = append(out, *person)
	}
	return out
}

func (s *PeopleStore) AddPerson(name, accessID, status string, canAddOwnModel bool) (Person, error) {
	name = cleanPersonName(name)
	accessID = strings.TrimSpace(accessID)
	if name == "" || accessID == "" || !validPersonStatus(status) {
		return Person{}, errors.New("нужны имя, код доступа и статус admin или member")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.people) >= maxPeople {
		return Person{}, ErrTooManyPeople
	}
	for _, person := range s.people {
		if person.AccessID == accessID {
			return Person{}, ErrPeopleExists
		}
	}
	person := Person{
		ID:             newID("person"),
		Name:           name,
		AccessID:       accessID,
		Status:         status,
		CanAddOwnModel: canAddOwnModel,
		CreatedAt:      time.Now().UnixMilli(),
	}
	s.people[person.ID] = &person
	if err := s.saveLocked(); err != nil {
		delete(s.people, person.ID)
		return Person{}, err
	}
	return person, nil
}

func (s *PeopleStore) PatchPerson(id, name, status string, canAddOwnModel *bool) (Person, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	person, ok := s.people[id]
	if !ok {
		return Person{}, ErrNotFound
	}
	if person.ID == ownerPersonID {
		return Person{}, ErrPeopleForbidden
	}
	previous := *person
	if strings.TrimSpace(name) != "" {
		person.Name = cleanPersonName(name)
	}
	if status != "" {
		if !validPersonStatus(status) {
			return Person{}, errors.New("статус может быть admin или member")
		}
		person.Status = status
	}
	if canAddOwnModel != nil {
		person.CanAddOwnModel = *canAddOwnModel
	}
	if err := s.saveLocked(); err != nil {
		*person = previous
		return Person{}, err
	}
	return *person, nil
}

func (s *PeopleStore) CreateRoom(kind, title, projectID, creatorID string, memberIDs []string) (PeopleRoom, error) {
	if !validRoomKind(kind) {
		return PeopleRoom{}, errors.New("вид комнаты: chat, project, channel или dm")
	}
	projectID = strings.TrimSpace(projectID)
	if kind == "project" && projectID == "" {
		return PeopleRoom{}, errors.New("комнате проекта нужен проект")
	}
	if kind != "project" {
		projectID = ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.people[creatorID]; !ok {
		return PeopleRoom{}, ErrNotFound
	}
	if len(s.rooms) >= maxPeopleRooms {
		return PeopleRoom{}, ErrTooManyRooms
	}
	unique := []string{creatorID}
	seen := map[string]bool{creatorID: true}
	for _, id := range memberIDs {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		if _, ok := s.people[id]; !ok {
			return PeopleRoom{}, ErrNotFound
		}
		seen[id] = true
		unique = append(unique, id)
	}
	if kind == "dm" && len(unique) != 2 {
		return PeopleRoom{}, errors.New("личный чат — ровно два человека")
	}
	now := time.Now().UnixMilli()
	room := PeopleRoom{
		ID:        newID("room"),
		Kind:      kind,
		Title:     cleanRoomTitle(title),
		ProjectID: projectID,
		CreatedBy: creatorID,
		CreatedAt: now,
		UpdatedAt: now,
	}
	s.rooms[room.ID] = &room
	for _, personID := range unique {
		status := "member"
		if personID == creatorID {
			status = "owner"
		}
		member := RoomMember{RoomID: room.ID, PersonID: personID, Status: status}
		s.members[memberKey(room.ID, personID)] = &member
	}
	if err := s.saveLocked(); err != nil {
		delete(s.rooms, room.ID)
		for _, personID := range unique {
			delete(s.members, memberKey(room.ID, personID))
		}
		return PeopleRoom{}, err
	}
	return room, nil
}

func (s *PeopleStore) GetRoom(id string) (PeopleRoom, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	room, ok := s.rooms[id]
	if !ok {
		return PeopleRoom{}, false
	}
	return *room, true
}

func (s *PeopleStore) ListRooms() []PeopleRoom {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]PeopleRoom, 0, len(s.rooms))
	for _, room := range s.rooms {
		out = append(out, *room)
	}
	return out
}

func (s *PeopleStore) Member(roomID, personID string) (RoomMember, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	member, ok := s.members[memberKey(roomID, personID)]
	if !ok {
		return RoomMember{}, false
	}
	return *member, true
}

func (s *PeopleStore) ListMembers(roomID string) []RoomMember {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]RoomMember, 0)
	for _, member := range s.members {
		if member.RoomID == roomID {
			out = append(out, *member)
		}
	}
	return out
}

func (s *PeopleStore) AddRoomMember(roomID, personID, status string) (RoomMember, error) {
	if status == "" {
		status = "member"
	}
	if status != "admin" && status != "member" {
		return RoomMember{}, errors.New("статус в комнате: admin или member")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.rooms[roomID]; !ok {
		return RoomMember{}, ErrNotFound
	}
	if _, ok := s.people[personID]; !ok {
		return RoomMember{}, ErrNotFound
	}
	if _, ok := s.members[memberKey(roomID, personID)]; ok {
		return RoomMember{}, ErrPeopleExists
	}
	member := RoomMember{RoomID: roomID, PersonID: personID, Status: status}
	s.members[memberKey(roomID, personID)] = &member
	if err := s.saveLocked(); err != nil {
		delete(s.members, memberKey(roomID, personID))
		return RoomMember{}, err
	}
	return member, nil
}

func (s *PeopleStore) Messages(roomID string) []PersonMessage {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list := s.messages[roomID]
	out := make([]PersonMessage, len(list))
	copy(out, list)
	return out
}

func (s *PeopleStore) AppendMessage(roomID string, author Person, content string) (PersonMessage, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return PersonMessage{}, errors.New("пустое сообщение")
	}
	if int64(len(content)) > maxMessageBytes {
		return PersonMessage{}, ErrMessageTooLarge
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	room, ok := s.rooms[roomID]
	if !ok {
		return PersonMessage{}, ErrNotFound
	}
	if len(s.messages[roomID]) >= maxMessagesPerSession {
		return PersonMessage{}, ErrSessionTooLarge
	}
	message := PersonMessage{
		ID:         newID("pmsg"),
		RoomID:     roomID,
		AuthorID:   author.ID,
		AuthorName: author.Name,
		Content:    content,
		CreatedAt:  time.Now().UnixMilli(),
	}
	s.messages[roomID] = append(s.messages[roomID], message)
	room.UpdatedAt = message.CreatedAt
	if err := s.saveLocked(); err != nil {
		s.messages[roomID] = s.messages[roomID][:len(s.messages[roomID])-1]
		return PersonMessage{}, err
	}
	return message, nil
}

func (s *PeopleStore) AddModel(roomID, memberID, name, addedBy string) (RoomModel, error) {
	memberID = strings.TrimSpace(memberID)
	name = cleanPersonName(name)
	if memberID == "" || name == "" {
		return RoomModel{}, errors.New("нужны имя и id модели")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	room, ok := s.rooms[roomID]
	if !ok {
		return RoomModel{}, ErrNotFound
	}
	for _, model := range room.Models {
		if model.MemberID == memberID {
			return RoomModel{}, ErrPeopleExists
		}
	}
	if len(room.Models) >= maxRoomModels {
		return RoomModel{}, ErrTooManyRooms
	}
	model := RoomModel{MemberID: memberID, Name: name, AddedBy: addedBy}
	room.Models = append(room.Models, model)
	room.UpdatedAt = time.Now().UnixMilli()
	if err := s.saveLocked(); err != nil {
		room.Models = room.Models[:len(room.Models)-1]
		return RoomModel{}, err
	}
	return model, nil
}

// PatchRoomLimits сохраняет перечень вовлечения и потолки комнаты.
func (s *PeopleStore) PatchRoomLimits(roomID string, engage []RoomEngage, capTokens, capMoney float64) (PeopleRoom, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	room, ok := s.rooms[roomID]
	if !ok {
		return PeopleRoom{}, ErrNotFound
	}
	prevEngage := room.Engage
	prevTokens := room.CapTokens
	prevMoney := room.CapMoney
	room.Engage = cleanEngage(engage)
	if capTokens > 0 {
		room.CapTokens = capTokens
	} else {
		room.CapTokens = 0
	}
	if capMoney > 0 {
		room.CapMoney = capMoney
	} else {
		room.CapMoney = 0
	}
	room.UpdatedAt = time.Now().UnixMilli()
	if err := s.saveLocked(); err != nil {
		room.Engage = prevEngage
		room.CapTokens = prevTokens
		room.CapMoney = prevMoney
		return PeopleRoom{}, err
	}
	return *room, nil
}

// DeleteRoom убирает комнату, её участников и сообщения.
func (s *PeopleStore) DeleteRoom(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	room, ok := s.rooms[id]
	if !ok {
		return ErrNotFound
	}
	removedMembers := make([]*RoomMember, 0)
	for key, member := range s.members {
		if member.RoomID == id {
			removedMembers = append(removedMembers, member)
			delete(s.members, key)
		}
	}
	messages := s.messages[id]
	delete(s.rooms, id)
	delete(s.messages, id)
	if err := s.saveLocked(); err != nil {
		s.rooms[id] = room
		for _, member := range removedMembers {
			s.members[memberKey(member.RoomID, member.PersonID)] = member
		}
		if messages != nil {
			s.messages[id] = messages
		}
		return err
	}
	return nil
}

// PatchMemberRole меняет роль участника комнаты.
func (s *PeopleStore) PatchMemberRole(roomID, personID, role string) (RoomMember, error) {
	role = strings.TrimSpace(role)
	if !validRoomRole(role) {
		return RoomMember{}, errors.New("роль: code, autonomous или пусто")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	member, ok := s.members[memberKey(roomID, personID)]
	if !ok {
		return RoomMember{}, ErrNotFound
	}
	prev := member.Role
	member.Role = role
	if err := s.saveLocked(); err != nil {
		member.Role = prev
		return RoomMember{}, err
	}
	return *member, nil
}

// FindDM ищет личный чат ровно этих двух людей.
func (s *PeopleStore) FindDM(a, b string) (PeopleRoom, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if a == "" || b == "" || a == b {
		return PeopleRoom{}, false
	}
	for _, room := range s.rooms {
		if room.Kind != "dm" {
			continue
		}
		left, leftOK := s.members[memberKey(room.ID, a)]
		right, rightOK := s.members[memberKey(room.ID, b)]
		if !leftOK || !rightOK || left == nil || right == nil {
			continue
		}
		count := 0
		for _, member := range s.members {
			if member.RoomID == room.ID {
				count++
			}
		}
		if count == 2 {
			return *room, true
		}
	}
	return PeopleRoom{}, false
}
