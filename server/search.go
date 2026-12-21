package main

// Поиск по диалогам и комнатам людей.
// Отдаётся сохранённый текст: сервер значения масок не подставляет.
// Мысли и вызовы инструментов в выдачу не попадают.

import (
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	searchHitLimit       = 50
	searchSnippetRadius  = 40
	maxSearchQueryRunes  = 200
)

// SearchHit — одно совпадение. Kind: session или room.
type SearchHit struct {
	Kind      string `json:"kind"`
	SessionID string `json:"sessionId,omitempty"`
	RoomID    string `json:"roomId,omitempty"`
	MessageID string `json:"messageId,omitempty"`
	ProjectID string `json:"projectId,omitempty"`
	Title     string `json:"title"`
	Snippet   string `json:"snippet"`
	UpdatedAt int64  `json:"updatedAt"`
}

func searchNeedle(query string) (string, bool) {
	needle := strings.TrimSpace(query)
	if needle == "" || utf8.RuneCountInString(needle) > maxSearchQueryRunes {
		return "", false
	}
	return strings.ToLower(needle), true
}

func searchSnippet(text, needle string) string {
	all := []rune(text)
	lower := []rune(strings.ToLower(text))
	query := []rune(needle)
	at := -1
	if len(query) > 0 && len(lower) >= len(query) {
		for i := 0; i+len(query) <= len(lower); i++ {
			if string(lower[i:i+len(query)]) == needle {
				at = i
				break
			}
		}
	}
	if at < 0 {
		if len(all) > searchSnippetRadius*2 {
			return string(all[:searchSnippetRadius*2])
		}
		return text
	}
	source := all
	if len(lower) != len(all) {
		source = lower
	}
	start := at - searchSnippetRadius
	if start < 0 {
		start = 0
	}
	end := at + len(query) + searchSnippetRadius
	if end > len(source) {
		end = len(source)
	}
	body := strings.TrimSpace(string(source[start:end]))
	if start > 0 {
		body = "…" + body
	}
	if end < len(source) {
		body += "…"
	}
	return body
}

func searchableMessage(kind, content string) bool {
	if kind == "thought" || kind == "tool_calls" {
		return false
	}
	return strings.TrimSpace(content) != ""
}

func (a *API) searchVisible(principal Principal, person *Person, query string) []SearchHit {
	needle, ok := searchNeedle(query)
	if !ok {
		return nil
	}
	hits := make([]SearchHit, 0)
	for _, session := range a.store.List() {
		if !canSeeSession(principal, session) {
			continue
		}
		if strings.Contains(strings.ToLower(session.Title), needle) {
			hits = append(hits, SearchHit{
				Kind:      "session",
				SessionID: session.ID,
				ProjectID: session.ProjectID,
				Title:     session.Title,
				Snippet:   session.Title,
				UpdatedAt: session.UpdatedAt,
			})
		}
		_, messages, err := a.store.Get(session.ID)
		if err != nil {
			continue
		}
		for _, message := range messages {
			if !searchableMessage(message.Kind, message.Content) {
				continue
			}
			if !strings.Contains(strings.ToLower(message.Content), needle) {
				continue
			}
			hits = append(hits, SearchHit{
				Kind:      "session",
				SessionID: session.ID,
				MessageID: message.ID,
				ProjectID: session.ProjectID,
				Title:     session.Title,
				Snippet:   searchSnippet(message.Content, needle),
				UpdatedAt: session.UpdatedAt,
			})
		}
	}
	if person != nil && a.people != nil {
		for _, room := range a.people.ListRooms() {
			if !a.roomVisible(*person, room, principal) {
				continue
			}
			if strings.Contains(strings.ToLower(room.Title), needle) {
				hits = append(hits, SearchHit{
					Kind:      "room",
					RoomID:    room.ID,
					ProjectID: room.ProjectID,
					Title:     room.Title,
					Snippet:   room.Title,
					UpdatedAt: room.UpdatedAt,
				})
			}
			for _, message := range a.people.Messages(room.ID) {
				if !strings.Contains(strings.ToLower(message.Content), needle) {
					continue
				}
				hits = append(hits, SearchHit{
					Kind:      "room",
					RoomID:    room.ID,
					MessageID: message.ID,
					ProjectID: room.ProjectID,
					Title:     room.Title,
					Snippet:   searchSnippet(message.Content, needle),
					UpdatedAt: message.CreatedAt,
				})
			}
		}
	}
	sort.Slice(hits, func(i, j int) bool {
		if hits[i].UpdatedAt != hits[j].UpdatedAt {
			return hits[i].UpdatedAt > hits[j].UpdatedAt
		}
		if hits[i].SessionID != hits[j].SessionID {
			return hits[i].SessionID < hits[j].SessionID
		}
		return hits[i].RoomID < hits[j].RoomID
	})
	if len(hits) > searchHitLimit {
		hits = hits[:searchHitLimit]
	}
	return hits
}
