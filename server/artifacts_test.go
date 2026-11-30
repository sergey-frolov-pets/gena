package main

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"testing"
)

// Сохранение, список, скачивание, правка, zip и удаление артефакта.
func TestArtifactCRUD(t *testing.T) {
	testSrv := newTestServer(t)

	code, raw := do(t, testSrv, "POST", "/api/projects", map[string]any{"name": "Отчёты"}, "secret")
	if code != 201 {
		t.Fatalf("проект: код %d, %s", code, raw)
	}
	project := decode[Project](t, raw)

	payload := []byte("# Отчёт\n\nтекст артефакта")
	code, raw = do(t, testSrv, "POST", "/api/projects/"+project.ID+"/artifacts", map[string]any{
		"name":   "отчёт.md",
		"mime":   "text/markdown",
		"data":   payload,
		"note":   "выгрузка ответа",
		"origin": "message",
	}, "secret")
	if code != 201 {
		t.Fatalf("артефакт: код %d, %s", code, raw)
	}
	artifact := decode[Artifact](t, raw)
	if artifact.Kind != "text" || artifact.Bytes != int64(len(payload)) || artifact.Version != 1 {
		t.Fatalf("артефакт разобран неверно: %+v", artifact)
	}

	// Список отдаёт файл, лимиты и занятое место.
	code, raw = do(t, testSrv, "GET", "/api/projects/"+project.ID+"/artifacts", nil, "secret")
	if code != 200 {
		t.Fatalf("список: код %d, %s", code, raw)
	}
	list := decode[struct {
		Items  []Artifact     `json:"items"`
		Stats  ArtifactStats  `json:"stats"`
		Limits ArtifactLimits `json:"limits"`
	}](t, raw)
	if len(list.Items) != 1 || list.Stats.ProjectBytes != int64(len(payload)) {
		t.Fatalf("список пуст или статистика неверна: %+v", list)
	}
	if list.Limits.MaxFileBytes != defaultArtifactLimits().MaxFileBytes {
		t.Fatalf("лимиты по умолчанию не пришли: %+v", list.Limits)
	}

	// Содержимое скачивается байт в байт.
	req, _ := http.NewRequest("GET", testSrv.URL+"/api/projects/"+project.ID+"/artifacts/"+artifact.ID, nil)
	req.Header.Set("Authorization", "Bearer secret")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	if response.StatusCode != 200 || !bytes.Equal(body, payload) {
		t.Fatalf("содержимое не совпало: код %d, %q", response.StatusCode, body)
	}

	// Правка: имя, подпись, закрепление.
	code, raw = do(t, testSrv, "PATCH", "/api/projects/"+project.ID+"/artifacts/"+artifact.ID, map[string]any{
		"name":   "итог.md",
		"pinned": true,
	}, "secret")
	if code != 200 {
		t.Fatalf("patch: код %d, %s", code, raw)
	}
	updated := decode[Artifact](t, raw)
	if updated.Name != "итог.md" || !updated.Pinned {
		t.Fatalf("patch не применился: %+v", updated)
	}

	// Zip содержит файл под новым именем.
	code, raw = do(t, testSrv, "GET", "/api/projects/"+project.ID+"/artifacts.zip", nil, "secret")
	if code != 200 {
		t.Fatalf("zip: код %d", code)
	}
	reader, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("zip не разобрался: %v", err)
	}
	if len(reader.File) != 1 || reader.File[0].Name != "итог.md" {
		t.Fatalf("в архиве не тот файл: %+v", reader.File)
	}

	// Удаление убирает запись и блоб.
	code, _ = do(t, testSrv, "DELETE", "/api/projects/"+project.ID+"/artifacts/"+artifact.ID, nil, "secret")
	if code != 200 {
		t.Fatalf("delete: код %d", code)
	}
	code, _ = do(t, testSrv, "GET", "/api/projects/"+project.ID+"/artifacts/"+artifact.ID, nil, "secret")
	if code != 404 {
		t.Fatalf("удалённый артефакт отдаётся: код %d", code)
	}
}

// Лимиты сервера: файл сверх лимита и переполнение проекта отклоняются.
func TestArtifactLimits(t *testing.T) {
	testSrv := newTestServer(t)
	_, raw := do(t, testSrv, "POST", "/api/projects", map[string]any{"name": "Лимиты"}, "secret")
	project := decode[Project](t, raw)

	code, raw := do(t, testSrv, "PATCH", "/api/artifacts/limits", map[string]any{
		"maxFileBytes":  10,
		"maxPerProject": 1,
		"maxTotalBytes": 1024,
	}, "secret")
	if code != 200 {
		t.Fatalf("настройка лимитов: код %d, %s", code, raw)
	}
	limits := decode[ArtifactLimits](t, raw)
	if limits.MaxPerProject != 1 {
		t.Fatalf("лимит не сохранился: %+v", limits)
	}

	code, _ = do(t, testSrv, "POST", "/api/projects/"+project.ID+"/artifacts", map[string]any{
		"name": "большой.txt",
		"data": []byte("этот файл точно больше десяти байт"),
	}, "secret")
	if code != 413 {
		t.Fatalf("ожидал 413 за размер, получил %d", code)
	}

	code, _ = do(t, testSrv, "POST", "/api/projects/"+project.ID+"/artifacts", map[string]any{
		"name": "первый.txt",
		"data": []byte("ок"),
	}, "secret")
	if code != 201 {
		t.Fatalf("первый файл: код %d", code)
	}
	code, _ = do(t, testSrv, "POST", "/api/projects/"+project.ID+"/artifacts", map[string]any{
		"name": "второй.txt",
		"data": []byte("ок"),
	}, "secret")
	if code != 409 {
		t.Fatalf("ожидал 409 за предел проекта, получил %d", code)
	}
}

// Один и тот же файл в двух проектах хранится один раз: блоб общий,
// удаление из одного проекта не ломает второй.
func TestArtifactDedupe(t *testing.T) {
	testSrv := newTestServer(t)
	_, raw := do(t, testSrv, "POST", "/api/projects", map[string]any{"name": "А"}, "secret")
	first := decode[Project](t, raw)
	_, raw = do(t, testSrv, "POST", "/api/projects", map[string]any{"name": "Б"}, "secret")
	second := decode[Project](t, raw)

	payload := []byte("одинаковый файл")
	save := func(projectID, name string) Artifact {
		code, raw := do(t, testSrv, "POST", "/api/projects/"+projectID+"/artifacts", map[string]any{
			"name": name,
			"data": payload,
		}, "secret")
		if code != 201 {
			t.Fatalf("сохранение: код %d, %s", code, raw)
		}
		return decode[Artifact](t, raw)
	}
	a := save(first.ID, "файл.txt")
	b := save(second.ID, "файл.txt")
	if a.SHA256 != b.SHA256 {
		t.Fatalf("sha разошлись: %s и %s", a.SHA256, b.SHA256)
	}

	code, _ := do(t, testSrv, "DELETE", "/api/projects/"+first.ID+"/artifacts/"+a.ID, nil, "secret")
	if code != 200 {
		t.Fatalf("удаление: код %d", code)
	}
	code, raw = do(t, testSrv, "GET", "/api/projects/"+second.ID+"/artifacts/"+b.ID, nil, "secret")
	if code != 200 || !bytes.Equal(raw, payload) {
		t.Fatalf("второй проект потерял файл: код %d, %q", code, raw)
	}
}

// Удаление проекта уносит его артефакты.
func TestArtifactRemovedWithProject(t *testing.T) {
	testSrv := newTestServer(t)
	_, raw := do(t, testSrv, "POST", "/api/projects", map[string]any{"name": "Временный"}, "secret")
	project := decode[Project](t, raw)
	code, raw := do(t, testSrv, "POST", "/api/projects/"+project.ID+"/artifacts", map[string]any{
		"name": "файл.txt",
		"data": []byte("содержимое"),
	}, "secret")
	if code != 201 {
		t.Fatalf("сохранение: код %d, %s", code, raw)
	}
	code, _ = do(t, testSrv, "DELETE", "/api/projects/"+project.ID, nil, "secret")
	if code != 200 {
		t.Fatalf("удаление проекта: код %d", code)
	}
	code, _ = do(t, testSrv, "GET", "/api/projects/"+project.ID+"/artifacts", nil, "secret")
	if code != 404 {
		t.Fatalf("артефакты удалённого проекта видны: код %d", code)
	}
}
