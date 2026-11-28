package main

// Прокси к локальному сервису ПД (/root/pii-service, 127.0.0.1:8790).
//
// Наружу открыт только gena-server: браузер ходит на /api/pii/..., а сервис ПД
// остаётся на loopback. Авторизация — общая, из withAuth (токен владельца или
// код доступа gac_…), поэтому отдельного ключа сервису не нужно.
//
// Клиент Gena использует это как «модель ПД на своём сервере»: адрес
// https://<домен>/api/pii, ключ — код доступа. Формат ответа OpenAI-совместимый,
// потому что его уже разбирает src/lib/privacy/model-scan.ts.

import (
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	piiDefaultURL   = "http://127.0.0.1:8790"
	piiMaxBodyBytes = 4 << 20 // 4 МБ: сообщение чата столько не занимает
	piiMaxRespBytes = 8 << 20
	piiTimeout      = 30 * time.Second
)

func piiTarget() string {
	if v := strings.TrimSpace(os.Getenv("GENA_PII_URL")); v != "" {
		return strings.TrimRight(v, "/")
	}
	return piiDefaultURL
}

func (a *API) piiRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/pii/health", a.piiProxy)
	mux.HandleFunc("POST /api/pii/check", a.piiProxy)
	mux.HandleFunc("POST /api/pii/v1/chat/completions", a.piiProxy)
}

// piiProxy пересылает запрос в сервис ПД и возвращает его ответ как есть.
// Тело не разбирается: сервис и клиент договариваются сами, сервер — только шлюз.
func (a *API) piiProxy(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/pii")
	if path == "" || path == "/" {
		writeError(w, http.StatusNotFound, "укажите путь сервиса ПД")
		return
	}

	req, err := http.NewRequestWithContext(r.Context(), r.Method, piiTarget()+path, r.Body)
	if err != nil {
		writeError(w, http.StatusBadGateway, "сервис ПД: "+err.Error())
		return
	}
	req.ContentLength = r.ContentLength
	req.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: piiTimeout}
	resp, err := client.Do(req)
	if err != nil {
		// Сервис не поднят или не ответил: это не ошибка клиента.
		writeError(w, http.StatusBadGateway, "сервис ПД недоступен")
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(resp.Body, piiMaxRespBytes))
}
