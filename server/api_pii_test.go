package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Сервис ПД в тестах — заглушка: важна только пересылка пути, тела и ответа.
func piiStub(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			http.NotFound(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "Сергей") {
			t.Errorf("тело не дошло до сервиса: %q", string(body))
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"{\"findings\":[]}"}}]}`))
	}))
}

func piiServer(t *testing.T, target string) *httptest.Server {
	t.Helper()
	t.Setenv("GENA_PII_URL", target)
	api := &API{client: &http.Client{}}
	mux := http.NewServeMux()
	api.piiRoutes(mux)
	return httptest.NewServer(withAuth(mux, "secret"))
}

func TestPIIProxyForwards(t *testing.T) {
	stub := piiStub(t)
	defer stub.Close()
	srv := piiServer(t, stub.URL)
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/pii/v1/chat/completions",
		strings.NewReader(`{"messages":[{"role":"user","content":"Сергей Иванов"}]}`))
	req.Header.Set("Authorization", "Bearer secret")
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("статус: %d", resp.StatusCode)
	}
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("ответ не JSON: %v", err)
	}
	if _, ok := out["choices"]; !ok {
		t.Fatalf("нет поля choices: %v", out)
	}
}

func TestPIIProxyNeedsToken(t *testing.T) {
	stub := piiStub(t)
	defer stub.Close()
	srv := piiServer(t, stub.URL)
	defer srv.Close()

	resp, err := http.Post(srv.URL+"/api/pii/v1/chat/completions", "application/json",
		strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("без токена ждал 401, получил %d", resp.StatusCode)
	}
}

func TestPIIProxyServiceDown(t *testing.T) {
	srv := piiServer(t, "http://127.0.0.1:1") // порт, где никто не слушает
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/pii/health", nil)
	req.Header.Set("Authorization", "Bearer secret")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadGateway {
		t.Fatalf("ждал 502, получил %d", resp.StatusCode)
	}
}

// Сервис ПД без /v1/models: список моделей собирается из /health,
// чтобы клиент «поиск ПД моделью» видел, что подставлять.
func TestPIIModelsFromHealth(t *testing.T) {
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"status":"ok","model":"edge-int8"}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer stub.Close()
	srv := piiServer(t, stub.URL)
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/pii/v1/models", nil)
	req.Header.Set("Authorization", "Bearer secret")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("статус: %d", resp.StatusCode)
	}
	var out struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("ответ не JSON: %v", err)
	}
	if len(out.Data) != 1 || out.Data[0].ID != "edge-int8" {
		t.Fatalf("список моделей: %+v", out.Data)
	}
}

// Сервис ПД со своим /v1/models: ответ пересылается как есть.
func TestPIIModelsPassthrough(t *testing.T) {
	stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"edge-int8"},{"id":"base"}]}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer stub.Close()
	srv := piiServer(t, stub.URL)
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/pii/v1/models", nil)
	req.Header.Set("Authorization", "Bearer secret")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("ответ не JSON: %v", err)
	}
	if len(out.Data) != 2 {
		t.Fatalf("ждал 2 модели, получил %+v", out.Data)
	}
}
