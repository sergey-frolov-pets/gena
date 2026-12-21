package main

import (
	"net/http"
	"strings"
	"unicode/utf8"
)

func (a *API) searchRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/search", a.search)
}

func (a *API) search(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if query == "" {
		writeJSON(w, http.StatusOK, map[string]any{"hits": []SearchHit{}})
		return
	}
	if utf8.RuneCountInString(query) > maxSearchQueryRunes {
		writeError(w, http.StatusBadRequest, "запрос слишком длинный")
		return
	}
	principal := principalOf(r)
	var person *Person
	if a.people != nil {
		if principal.IsOwner() {
			owner := a.people.Owner()
			person = &owner
		} else if found, ok := a.people.ByAccess(principal.AccessID); ok {
			person = &found
		}
	}
	hits := a.searchVisible(principal, person, query)
	if hits == nil {
		hits = []SearchHit{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"hits": hits})
}
