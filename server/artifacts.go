package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Артефакты — файлы, которые проект производит и которыми хочет делиться:
// выгрузки ответов, отчёты, картинки, документы. Хранятся отдельно от сессий,
// чтобы не раздувать лимиты диалогов:
//
//	<data>/artifacts/<projectId>/manifest.json — описания файлов, источник истины
//	<data>/blobs/<sha256>                      — содержимое, общее для всех проектов
//
// Один и тот же файл, сохранённый дважды, занимает место один раз (blobs),
// а в манифесте появляется новая версия с тем же sha256.
type Artifact struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	SessionID string `json:"sessionId,omitempty"`
	MessageID string `json:"messageId,omitempty"`
	// Origin — откуда взялся файл: message, agent или upload.
	Origin    string `json:"origin,omitempty"`
	Name      string `json:"name"`
	Kind      string `json:"kind,omitempty"`
	Mime      string `json:"mime,omitempty"`
	Bytes     int64  `json:"bytes"`
	SHA256    string `json:"sha256,omitempty"`
	Version   int    `json:"version"`
	Note      string `json:"note,omitempty"`
	Pinned    bool   `json:"pinned,omitempty"`
	Author    string `json:"author,omitempty"`
	CreatedAt int64  `json:"createdAt"`
}

// ArtifactLimits — настройка сервера, а не клиента: клиент только показывает.
type ArtifactLimits struct {
	MaxFileBytes  int64 `json:"maxFileBytes"`
	MaxPerProject int   `json:"maxPerProject"`
	MaxTotalBytes int64 `json:"maxTotalBytes"`
}

// ArtifactStats — сколько уже занято: для индикатора в интерфейсе.
type ArtifactStats struct {
	ProjectCount int   `json:"projectCount"`
	ProjectBytes int64 `json:"projectBytes"`
	TotalCount   int   `json:"totalCount"`
	TotalBytes   int64 `json:"totalBytes"`
}

var (
	ErrArtifactTooLarge = errors.New("артефакт больше допустимого размера")
	ErrArtifactLimit    = errors.New("в проекте слишком много артефактов")
	ErrArtifactNoSpace  = errors.New("на сервере закончилось место для артефактов")
)

const artifactsConfigName = "artifacts.json"

func defaultArtifactLimits() ArtifactLimits {
	return ArtifactLimits{
		MaxFileBytes:  20 << 20,  // 20 МБ
		MaxPerProject: 500,       // файлов в проекте
		MaxTotalBytes: 512 << 20, // 512 МБ на сервер
	}
}

func (s *Store) dirArtifacts() string { return filepath.Join(s.dir, "artifacts") }
func (s *Store) dirArtifactBlobs() string {
	return filepath.Join(s.dir, "blobs")
}

func (s *Store) artifactDir(projectID string) string {
	return filepath.Join(s.dirArtifacts(), projectID)
}

func (s *Store) artifactManifest(projectID string) string {
	return filepath.Join(s.artifactDir(projectID), "manifest.json")
}

func (s *Store) artifactLimitsFile() string {
	return filepath.Join(s.dir, artifactsConfigName)
}

// loadArtifactLimits читает настройку сервера; нет файла — значения по умолчанию
// и файл создаётся, чтобы владелец видел, что можно менять.
func (s *Store) loadArtifactLimits() error {
	s.artifactLimits = defaultArtifactLimits()
	raw, err := os.ReadFile(s.artifactLimitsFile())
	if err == nil {
		var limits ArtifactLimits
		if json.Unmarshal(raw, &limits) == nil {
			limits = normalizeArtifactLimits(limits)
			s.artifactLimits = limits
			return nil
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	return s.saveArtifactLimits(s.artifactLimits)
}

func normalizeArtifactLimits(limits ArtifactLimits) ArtifactLimits {
	def := defaultArtifactLimits()
	if limits.MaxFileBytes <= 0 {
		limits.MaxFileBytes = def.MaxFileBytes
	}
	if limits.MaxPerProject <= 0 {
		limits.MaxPerProject = def.MaxPerProject
	}
	if limits.MaxTotalBytes <= 0 {
		limits.MaxTotalBytes = def.MaxTotalBytes
	}
	return limits
}

func (s *Store) saveArtifactLimits(limits ArtifactLimits) error {
	raw, err := json.MarshalIndent(limits, "", "  ")
	if err != nil {
		return err
	}
	target := s.artifactLimitsFile()
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

func (s *Store) ArtifactLimits() ArtifactLimits {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.artifactLimits
}

func (s *Store) SetArtifactLimits(limits ArtifactLimits) (ArtifactLimits, error) {
	limits = normalizeArtifactLimits(limits)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.saveArtifactLimits(limits); err != nil {
		return ArtifactLimits{}, err
	}
	s.artifactLimits = limits
	return limits, nil
}

// loadArtifacts читает манифесты всех проектов при старте. Битый манифест
// теряет только артефакты этого проекта, сессии и проекты остаются.
func (s *Store) loadArtifacts() error {
	if err := os.MkdirAll(s.dirArtifacts(), 0o700); err != nil {
		return err
	}
	if err := os.MkdirAll(s.dirArtifactBlobs(), 0o700); err != nil {
		return err
	}
	entries, err := os.ReadDir(s.dirArtifacts())
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		projectID := entry.Name()
		raw, err := os.ReadFile(s.artifactManifest(projectID))
		if err != nil {
			if !os.IsNotExist(err) {
				logSkip(projectID, err)
			}
			continue
		}
		var items []Artifact
		if err := json.Unmarshal(raw, &items); err != nil {
			logSkip(projectID, err)
			continue
		}
		clean := make([]Artifact, 0, len(items))
		for _, item := range items {
			if item.ID == "" || item.Name == "" {
				continue
			}
			if item.ProjectID == "" {
				item.ProjectID = projectID
			}
			if item.Version <= 0 {
				item.Version = 1
			}
			clean = append(clean, item)
		}
		s.artifacts[projectID] = clean
	}
	// Блобы общие: считаем занятое по уникальным файлам на диске, а не по
	// сумме артефактов — иначе после рестарта лимит «съедался» бы дважды.
	s.artifactTotalCount = 0
	s.artifactTotalBytes = 0
	referenced := map[string]bool{}
	for _, items := range s.artifacts {
		for _, item := range items {
			s.artifactTotalCount++
			if item.SHA256 != "" {
				referenced[item.SHA256] = true
			}
		}
	}
	for sha := range referenced {
		if info, err := os.Stat(s.blobPath(sha)); err == nil {
			s.artifactTotalBytes += info.Size()
		}
	}
	return nil
}

func (s *Store) artifactListLocked(projectID string) []Artifact {
	items := s.artifacts[projectID]
	out := make([]Artifact, len(items))
	copy(out, items)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Pinned != out[j].Pinned {
			return out[i].Pinned
		}
		return out[i].CreatedAt > out[j].CreatedAt
	})
	return out
}

func (s *Store) ListArtifacts(projectID string) []Artifact {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.artifactListLocked(projectID)
}

// GetArtifact отдаёт описание и путь к содержимому.
func (s *Store) GetArtifact(projectID, artifactID string) (Artifact, string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, item := range s.artifacts[projectID] {
		if item.ID == artifactID {
			return item, s.blobPath(item.SHA256), nil
		}
	}
	return Artifact{}, "", ErrNotFound
}

func (s *Store) blobPath(sha string) string {
	return filepath.Join(s.dirArtifactBlobs(), sha+".bin")
}

func (s *Store) blobExists(sha string) bool {
	if sha == "" {
		return false
	}
	_, err := os.Stat(s.blobPath(sha))
	return err == nil
}

func (s *Store) saveManifestLocked(projectID string) error {
	dir := s.artifactDir(projectID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	items := s.artifacts[projectID]
	if items == nil {
		items = []Artifact{}
	}
	raw, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	target := s.artifactManifest(projectID)
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

// SaveArtifact кладёт файл в blobs и добавляет запись в манифест.
// Версия растёт, если имя уже встречалось: старые записи не затираются.
func (s *Store) SaveArtifact(artifact Artifact, data []byte) (Artifact, error) {
	if int64(len(data)) == 0 {
		return Artifact{}, errors.New("пустой файл")
	}
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])

	s.mu.Lock()
	defer s.mu.Unlock()
	if int64(len(data)) > s.artifactLimits.MaxFileBytes {
		return Artifact{}, ErrArtifactTooLarge
	}
	if len(s.artifacts[artifact.ProjectID]) >= s.artifactLimits.MaxPerProject {
		return Artifact{}, ErrArtifactLimit
	}
	extra := int64(len(data))
	if s.blobExists(sha) {
		extra = 0
	}
	if s.artifactTotalBytes+extra > s.artifactLimits.MaxTotalBytes {
		return Artifact{}, ErrArtifactNoSpace
	}

	artifact.ID = newID("a")
	artifact.ProjectID = strings.TrimSpace(artifact.ProjectID)
	artifact.Name = cleanArtifactName(artifact.Name)
	artifact.Kind = normalizeArtifactKind(artifact.Kind, artifact.Mime, artifact.Name)
	artifact.Bytes = int64(len(data))
	artifact.SHA256 = sha
	artifact.CreatedAt = time.Now().UnixMilli()
	artifact.Version = 1
	for _, item := range s.artifacts[artifact.ProjectID] {
		if strings.EqualFold(item.Name, artifact.Name) && item.Version >= artifact.Version {
			artifact.Version = item.Version + 1
		}
	}

	if extra > 0 {
		if err := os.MkdirAll(s.dirArtifactBlobs(), 0o700); err != nil {
			return Artifact{}, err
		}
		target := s.blobPath(sha)
		tmp := target + ".tmp"
		if err := os.WriteFile(tmp, data, 0o600); err != nil {
			return Artifact{}, fmt.Errorf("запись блоба: %w", err)
		}
		if err := os.Rename(tmp, target); err != nil {
			return Artifact{}, fmt.Errorf("переименование блоба: %w", err)
		}
	}

	previous := s.artifacts[artifact.ProjectID]
	s.artifacts[artifact.ProjectID] = append(append([]Artifact(nil), previous...), artifact)
	if err := s.saveManifestLocked(artifact.ProjectID); err != nil {
		s.artifacts[artifact.ProjectID] = previous
		if extra > 0 {
			_ = os.Remove(s.blobPath(sha))
		}
		return Artifact{}, err
	}
	s.artifactTotalCount++
	s.artifactTotalBytes += extra

	// Проект «оживает» в списке: артефакт — тоже изменение проекта.
	if project, ok := s.projects[artifact.ProjectID]; ok {
		project.UpdatedAt = time.Now().UnixMilli()
		_ = s.saveProject(artifact.ProjectID)
	}
	return artifact, nil
}

// UpdateArtifact меняет только подпись, имя и закрепление: содержимое неизменно.
func (s *Store) UpdateArtifact(projectID, artifactID string, name, note *string, pinned *bool) (Artifact, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.artifacts[projectID]
	for i := range items {
		if items[i].ID != artifactID {
			continue
		}
		previous := items[i]
		if name != nil {
			items[i].Name = cleanArtifactName(*name)
		}
		if note != nil {
			items[i].Note = strings.TrimSpace(*note)
		}
		if pinned != nil {
			items[i].Pinned = *pinned
		}
		if err := s.saveManifestLocked(projectID); err != nil {
			items[i] = previous
			return Artifact{}, err
		}
		return items[i], nil
	}
	return Artifact{}, ErrNotFound
}

func (s *Store) DeleteArtifact(projectID, artifactID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.artifacts[projectID]
	for i := range items {
		if items[i].ID != artifactID {
			continue
		}
		removed := items[i]
		next := append([]Artifact(nil), items[:i]...)
		next = append(next, items[i+1:]...)
		s.artifacts[projectID] = next
		if err := s.saveManifestLocked(projectID); err != nil {
			s.artifacts[projectID] = items
			return err
		}
		s.artifactTotalCount--
		// Блоб общий для всех проектов: место освобождается, только если
		// на него больше никто не ссылается.
		if !s.blobReferencedLocked(removed.SHA256) {
			if err := os.Remove(s.blobPath(removed.SHA256)); err == nil {
				s.artifactTotalBytes -= removed.Bytes
			}
		}
		return nil
	}
	return ErrNotFound
}

// blobReferencedLocked — есть ли ещё запись с этим sha. Вызывается под s.mu.
func (s *Store) blobReferencedLocked(sha string) bool {
	if sha == "" {
		return false
	}
	for _, items := range s.artifacts {
		for _, item := range items {
			if item.SHA256 == sha {
				return true
			}
		}
	}
	return false
}

// ArtifactStatsFor — занято проектом и всего: для индикатора лимитов.
func (s *Store) ArtifactStatsFor(projectID string) ArtifactStats {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var stats ArtifactStats
	for _, item := range s.artifacts[projectID] {
		stats.ProjectCount++
		stats.ProjectBytes += item.Bytes
	}
	stats.TotalCount = s.artifactTotalCount
	stats.TotalBytes = s.artifactTotalBytes
	return stats
}

// DeleteProjectArtifacts удаляет манифест и блобы, на которые больше никто
// не ссылается. Вызывается при удалении проекта.
func (s *Store) DeleteProjectArtifacts(projectID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deleteProjectArtifactsLocked(projectID)
}

// deleteProjectArtifactsLocked — та же уборка, но под уже взятым s.mu:
// DeleteProject держит блокировку и не может звать публичную версию.
func (s *Store) deleteProjectArtifactsLocked(projectID string) {
	delete(s.artifacts, projectID)
	_ = os.RemoveAll(s.artifactDir(projectID))

	// Пересчитываем занятое по факту: блобы общие, поэтому сумма размеров
	// артефактов здесь не годится — считаем уникальные файлы.
	s.artifactTotalCount = 0
	s.artifactTotalBytes = 0
	referenced := map[string]bool{}
	for _, items := range s.artifacts {
		for _, item := range items {
			s.artifactTotalCount++
			if item.SHA256 != "" {
				referenced[item.SHA256] = true
			}
		}
	}
	dir := s.dirArtifactBlobs()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := strings.TrimSuffix(entry.Name(), ".bin")
		if name == entry.Name() {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if referenced[name] {
			if info, err := entry.Info(); err == nil {
				s.artifactTotalBytes += info.Size()
			}
			continue
		}
		_ = os.Remove(path)
	}
}

// WriteArtifactZip собирает zip выбранных артефактов (пусто — всех).
func (s *Store) WriteArtifactZip(w io.Writer, projectID string, ids []string) error {
	wanted := map[string]bool{}
	for _, id := range ids {
		wanted[id] = true
	}
	items := s.ListArtifacts(projectID)
	zw := zip.NewWriter(w)
	used := map[string]int{}
	for _, item := range items {
		if len(wanted) > 0 && !wanted[item.ID] {
			continue
		}
		file, err := os.Open(s.blobPath(item.SHA256))
		if err != nil {
			continue
		}
		name := zipEntryName(item.Name, used)
		entry, err := zw.Create(name)
		if err == nil {
			_, err = io.Copy(entry, file)
		}
		_ = file.Close()
		if err != nil {
			_ = zw.Close()
			return err
		}
	}
	return zw.Close()
}

// zipEntryName делает имена в архиве уникальными: «отчёт.md», «отчёт (2).md».
func zipEntryName(name string, used map[string]int) string {
	clean := cleanArtifactName(name)
	key := strings.ToLower(clean)
	used[key]++
	if used[key] == 1 {
		return clean
	}
	ext := filepath.Ext(clean)
	base := strings.TrimSuffix(clean, ext)
	return fmt.Sprintf("%s (%d)%s", base, used[key], ext)
}

func cleanArtifactName(name string) string {
	name = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(name, "\r", " "), "\n", " "))
	name = strings.ReplaceAll(name, "/", "-")
	name = strings.ReplaceAll(name, "\\", "-")
	name = strings.TrimLeft(name, ".")
	if name == "" {
		return "артефакт"
	}
	if runes := []rune(name); len(runes) > 200 {
		return string(runes[:200])
	}
	return name
}

// normalizeArtifactKind сводит тип к четырём группам, по которым фильтрует
// интерфейс; источник истины — mime и расширение, присланный kind только
// подсказка.
func normalizeArtifactKind(kind, mime, name string) string {
	mime = strings.ToLower(strings.TrimSpace(mime))
	ext := strings.ToLower(filepath.Ext(name))
	switch {
	case strings.HasPrefix(mime, "image/"):
		return "image"
	case strings.HasPrefix(mime, "text/"), mime == "application/json", mime == "application/xml",
		ext == ".md", ext == ".txt", ext == ".csv", ext == ".json", ext == ".xml", ext == ".log":
		return "text"
	case mime == "application/pdf", strings.HasPrefix(mime, "application/vnd.openxmlformats"),
		strings.HasPrefix(mime, "application/msword"), strings.HasPrefix(mime, "application/vnd.ms-"),
		strings.HasPrefix(mime, "application/vnd.oasis"),
		ext == ".pdf", ext == ".doc", ext == ".docx", ext == ".xls", ext == ".xlsx",
		ext == ".ppt", ext == ".pptx", ext == ".odt", ext == ".ods":
		return "document"
	case mime == "application/zip", strings.HasPrefix(mime, "application/gzip"),
		ext == ".zip", ext == ".gz", ext == ".tar", ext == ".7z":
		return "archive"
	}
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "text", "image", "document", "archive":
		return strings.ToLower(strings.TrimSpace(kind))
	}
	return "other"
}
