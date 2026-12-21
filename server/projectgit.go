package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"
)

// Репозиторий артефактов серверного проекта.
// Ключи, справочник масок и файлы вне проекта сюда не кладутся.
// Сохранение поверх чужой ревизии останавливается: base должен совпасть
// с текущим коммитом файла.

const (
	maxGitPathRunes    = 240
	maxGitMessageRunes = 200
	maxGitFileBytes    = 20 << 20
	// maxGitLog — сколько последних коммитов отдаём для диаграммы истории.
	maxGitLog = 40
	// maxGitZipBytes — потолок несжатого содержимого zip папки проекта.
	maxGitZipBytes = 80 << 20
)

var (
	ErrGitPath     = errors.New("путь артефакта недопустим")
	ErrGitConflict = errors.New("файл успели изменить")
	ErrGitMissing  = errors.New("ревизия не найдена")
	ErrGitZipLarge = errors.New("архив папки больше предела")
	gitLocks       sync.Map
)

type GitRevision struct {
	Rev     string `json:"rev"`
	Author  string `json:"author"`
	At      int64  `json:"at"`
	Message string `json:"message"`
}

type GitFile struct {
	Path    string `json:"path"`
	Rev     string `json:"rev"`
	Content string `json:"content"`
}

func projectGitDir(dataDir, projectID string) string {
	return filepath.Join(dataDir, "git", filepath.Base(projectID))
}

func gitLock(projectID string) *sync.Mutex {
	lock, _ := gitLocks.LoadOrStore(projectID, &sync.Mutex{})
	return lock.(*sync.Mutex)
}

func cleanGitPath(raw string) (string, error) {
	path := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	if path == "" || strings.HasPrefix(path, "/") || utf8.RuneCountInString(path) > maxGitPathRunes {
		return "", ErrGitPath
	}
	clean := filepath.ToSlash(filepath.Clean(path))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", ErrGitPath
	}
	for _, part := range strings.Split(clean, "/") {
		if part == "" || part == "." || part == ".." || part == ".git" {
			return "", ErrGitPath
		}
		switch strings.ToLower(part) {
		case "tokens.json", "agents.json", "people.json":
			return "", ErrGitPath
		}
	}
	return clean, nil
}

func cleanGitMessage(raw string) (string, error) {
	message := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(raw, "\r", " "), "\n", " "))
	if message == "" {
		return "", errors.New("нужно короткое описание доработки")
	}
	if utf8.RuneCountInString(message) > maxGitMessageRunes {
		message = string([]rune(message)[:maxGitMessageRunes])
	}
	return message, nil
}

func runGit(dir string, args ...string) (string, error) {
	return runGitAs(dir, "", args...)
}

func runGitAs(dir, author string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_NOSYSTEM=1")
	if author != "" {
		cmd.Env = append(cmd.Env,
			"GIT_AUTHOR_NAME="+author,
			"GIT_AUTHOR_EMAIL=gena@localhost",
			"GIT_COMMITTER_NAME="+author,
			"GIT_COMMITTER_EMAIL=gena@localhost",
		)
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("git %s: %s", args[0], strings.TrimSpace(string(out)))
	}
	return string(out), nil
}

func ensureProjectRepo(dataDir, projectID string) (string, error) {
	dir := projectGitDir(dataDir, projectID)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", err
	}
	if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
		return dir, nil
	}
	if _, err := runGit(dir, "-c", "init.defaultBranch=main", "init"); err != nil {
		return "", err
	}
	if _, err := runGit(dir, "config", "user.name", "Gena"); err != nil {
		return "", err
	}
	if _, err := runGit(dir, "config", "user.email", "gena@localhost"); err != nil {
		return "", err
	}
	return dir, nil
}

func gitHeadExists(dir string) bool {
	_, err := runGit(dir, "rev-parse", "--verify", "HEAD")
	return err == nil
}

func fileRevision(dir, path string) string {
	if !gitHeadExists(dir) {
		return ""
	}
	out, err := runGit(dir, "log", "-1", "--format=%H", "--", path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(out)
}

func listGitFiles(dataDir, projectID string) ([]string, error) {
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return nil, err
	}
	if !gitHeadExists(dir) {
		return []string{}, nil
	}
	out, err := runGit(dir, "ls-tree", "-r", "--name-only", "HEAD")
	if err != nil {
		return nil, err
	}
	files := make([]string, 0)
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			files = append(files, line)
		}
	}
	return files, nil
}

func readGitFile(dataDir, projectID, rawPath, rev string) (GitFile, error) {
	path, err := cleanGitPath(rawPath)
	if err != nil {
		return GitFile{}, err
	}
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return GitFile{}, err
	}
	current := fileRevision(dir, path)
	if current == "" {
		return GitFile{}, ErrGitMissing
	}
	spec := "HEAD:" + path
	shown := current
	if rev = strings.TrimSpace(rev); rev != "" {
		if !validGitRev(rev) {
			return GitFile{}, ErrGitMissing
		}
		spec = rev + ":" + path
		shown = rev
	}
	content, err := runGit(dir, "show", spec)
	if err != nil {
		return GitFile{}, ErrGitMissing
	}
	return GitFile{Path: path, Rev: shown, Content: content}, nil
}

func gitHistory(dataDir, projectID, rawPath string) ([]GitRevision, error) {
	path, err := cleanGitPath(rawPath)
	if err != nil {
		return nil, err
	}
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return nil, err
	}
	if fileRevision(dir, path) == "" {
		return []GitRevision{}, nil
	}
	out, err := runGit(dir, "log", "--format=%H%x1f%an%x1f%at%x1f%s", "--", path)
	if err != nil {
		return nil, err
	}
	items := make([]GitRevision, 0)
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "\x1f", 4)
		if len(parts) != 4 {
			continue
		}
		var at int64
		_, _ = fmt.Sscan(parts[2], &at)
		items = append(items, GitRevision{Rev: parts[0], Author: parts[1], At: at * 1000, Message: parts[3]})
	}
	return items, nil
}

func saveGitFile(dataDir, projectID, rawPath, content, base, message, author string) (GitFile, error) {
	path, err := cleanGitPath(rawPath)
	if err != nil {
		return GitFile{}, err
	}
	note, err := cleanGitMessage(message)
	if err != nil {
		return GitFile{}, err
	}
	if len(content) > maxGitFileBytes {
		return GitFile{}, ErrArtifactTooLarge
	}
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return GitFile{}, err
	}
	current := fileRevision(dir, path)
	if strings.TrimSpace(base) != current {
		return GitFile{}, ErrGitConflict
	}
	full := filepath.Join(dir, filepath.FromSlash(path))
	if !strings.HasPrefix(full, dir+string(os.PathSeparator)) {
		return GitFile{}, ErrGitPath
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
		return GitFile{}, err
	}
	if err := os.WriteFile(full, []byte(content), 0o640); err != nil {
		return GitFile{}, err
	}
	if _, err := runGit(dir, "add", "--", path); err != nil {
		return GitFile{}, err
	}
	author = strings.TrimSpace(author)
	if author == "" {
		author = "Gena"
	}
	if _, err := runGitAs(dir, author, "commit", "-m", note, "--", path); err != nil {
		return GitFile{}, err
	}
	rev := fileRevision(dir, path)
	return GitFile{Path: path, Rev: rev, Content: content}, nil
}

func restoreGitFile(dataDir, projectID, rawPath, rev, base, message, author string) (GitFile, error) {
	old, err := readGitFile(dataDir, projectID, rawPath, rev)
	if err != nil {
		return GitFile{}, err
	}
	return saveGitFile(dataDir, projectID, rawPath, old.Content, base, message, author)
}

// cleanGitFolder принимает корень проекта (пустая строка) или путь папки внутри репозитория.
func cleanGitFolder(raw string) (string, error) {
	path := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	if path == "" || path == "." {
		return "", nil
	}
	return cleanGitPath(path)
}

func gitPathKind(dir, folder string) (string, error) {
	if folder == "" {
		if !gitHeadExists(dir) {
			return "", ErrGitMissing
		}
		return "tree", nil
	}
	out, err := runGit(dir, "cat-file", "-t", "HEAD:"+folder)
	if err != nil {
		return "", ErrGitMissing
	}
	return strings.TrimSpace(out), nil
}

func gitFolderBytes(dir, folder string) (int64, error) {
	args := []string{"ls-tree", "-r", "-l", "HEAD"}
	if folder != "" {
		args = append(args, "--", folder)
	}
	out, err := runGit(dir, args...)
	if err != nil {
		return 0, err
	}
	var total int64
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		size, err := strconv.ParseInt(fields[3], 10, 64)
		if err != nil || size < 0 {
			continue
		}
		total += size
		if total > maxGitZipBytes {
			return total, ErrGitZipLarge
		}
	}
	return total, nil
}

// gitLog отдаёт последние коммиты репозитория, новые первыми.
func gitLog(dataDir, projectID string) ([]GitRevision, error) {
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return nil, err
	}
	if !gitHeadExists(dir) {
		return []GitRevision{}, nil
	}
	out, err := runGit(dir, "log", "-n", strconv.Itoa(maxGitLog), "--format=%H%x1f%an%x1f%at%x1f%s")
	if err != nil {
		return nil, err
	}
	items := make([]GitRevision, 0)
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "\x1f", 4)
		if len(parts) != 4 {
			continue
		}
		var at int64
		_, _ = fmt.Sscan(parts[2], &at)
		items = append(items, GitRevision{Rev: parts[0], Author: parts[1], At: at * 1000, Message: parts[3]})
	}
	return items, nil
}

// prepareGitArchive проверяет папку и размер до того, как ответ уйдёт клиенту.
func prepareGitArchive(dataDir, projectID, rawPath string) (string, error) {
	folder, err := cleanGitFolder(rawPath)
	if err != nil {
		return "", err
	}
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return "", err
	}
	kind, err := gitPathKind(dir, folder)
	if err != nil {
		return "", err
	}
	if kind != "tree" {
		return "", ErrGitPath
	}
	if _, err := gitFolderBytes(dir, folder); err != nil {
		return "", err
	}
	return folder, nil
}

// writeGitArchive пишет zip папки из HEAD. Пустой folder — весь репозиторий.
func writeGitArchive(w io.Writer, dataDir, projectID, folder string) error {
	lock := gitLock(projectID)
	lock.Lock()
	defer lock.Unlock()
	dir, err := ensureProjectRepo(dataDir, projectID)
	if err != nil {
		return err
	}
	args := []string{"archive", "--format=zip", "HEAD"}
	if folder != "" {
		args = append(args, "--", folder)
	}
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_NOSYSTEM=1")
	cmd.Stdout = w
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("git archive: %s", strings.TrimSpace(stderr.String()))
	}
	return nil
}

func validGitRev(rev string) bool {
	if len(rev) < 7 || len(rev) > 40 {
		return false
	}
	for _, ch := range rev {
		if (ch < '0' || ch > '9') && (ch < 'a' || ch > 'f') {
			return false
		}
	}
	return true
}
