"""
Автопуш backend-проекта в GitHub для деплоя на Timeweb App Platform (Docker).
- Репозиторий: https://github.com/PrizmaCube/Grom.git
- Папка фронтенд/web/ не отправляется (у неё свой git_auto_push.py).
- Секреты (.env) и локальный кэш не пушатся.
- Версионирование через git tags.
- Timeweb собирает образ из Dockerfile в корне репозитория.

Запуск: python git_auto_push.py
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

# Корень проекта (где лежит скрипт)
БАЗОВАЯ_ДИРЕКТОРИЯ = Path(__file__).parent.resolve()

REMOTE_URL = "https://github.com/PrizmaCube/Grom.git"
REMOTE_NAME = "origin"
BRANCH_NAME = "main"
_GIT_EXECUTABLE: Optional[str] = None
ИСКЛЮЧИТЬ_ИЗ_PUSH = [
    "фронтенд/web",
    "node_modules",
    ".next",
    "__pycache__",
    ".pytest_cache",
    ".ruff_cache",
    ".env",
    ".venv",
    "venv",
    "кэш",
    "logs",
    "логи",
    "данные",
    "результаты",
    "состояние",
    "releases",
    ".git",
]


def find_git_executable() -> Optional[str]:
    """Найти git.exe: PATH, типичные пути Windows, where git."""
    candidates: List[str] = []

    which_git = shutil.which("git")
    if which_git:
        candidates.append(which_git)

    local_app = os.environ.get("LOCALAPPDATA", "")
    candidates.extend([
        r"C:\Program Files\Git\cmd\git.exe",
        r"C:\Program Files (x86)\Git\cmd\git.exe",
        os.path.join(local_app, "Programs", "Git", "cmd", "git.exe") if local_app else "",
    ])

    for path in candidates:
        if path and os.path.isfile(path):
            return os.path.normpath(path)

    try:
        result = subprocess.run(
            ["where", "git"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        if result.returncode == 0:
            for line in (result.stdout or "").splitlines():
                path = line.strip().strip('"')
                if path and os.path.isfile(path):
                    return os.path.normpath(path)
    except Exception:
        pass

    return None


def _ensure_git_executable() -> str:
    global _GIT_EXECUTABLE
    if _GIT_EXECUTABLE is None:
        _GIT_EXECUTABLE = find_git_executable()
    if not _GIT_EXECUTABLE:
        print(
            "❌ Git не найден. Установите Git for Windows "
            "(https://git-scm.com/download/win) и добавьте в PATH, "
            "либо переустановите с опцией «Add Git to PATH»."
        )
        sys.exit(1)
    return _GIT_EXECUTABLE


def _git_cmd(*args: str) -> List[str]:
    return [_ensure_git_executable(), *args]


def _format_cmd_line(args: List[str]) -> str:
    """Читаемая строка команды для лога (аргументы с пробелами в кавычках)."""
    parts = []
    for arg in args:
        s = str(arg)
        if any(c in s for c in ' \t"'):
            parts.append('"' + s.replace('"', '\\"') + '"')
        else:
            parts.append(s)
    return " ".join(parts)


def _git_env() -> dict:
    env = os.environ.copy()
    env.setdefault("PYTHONIOENCODING", "utf-8")
    env.setdefault("LC_ALL", "C.UTF-8")
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def _run_git(args: List[str], описание, timeout=300, ignore_errors=False, cwd=None):
    """Запуск git через список аргументов (без shell)."""
    cwd = cwd or БАЗОВАЯ_ДИРЕКТОРИЯ
    if args and args[0] == "git":
        args = _git_cmd(*args[1:])
    elif not args or args[0] != _ensure_git_executable():
        args = _git_cmd(*args)
    cmd_line = _format_cmd_line(args)
    try:
        print(f"🔄 {описание}...")
        print(f"   Команда: {cmd_line}")
        result = subprocess.run(
            args,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=_git_env(),
        )
        if result.returncode != 0 and not ignore_errors:
            print(f"❌ Ошибка: {описание}")
            err = (result.stderr or result.stdout or "").strip()
            if err:
                print(f"   STDERR: {err[:500]}")
            return False
        out = (result.stdout or "").strip()
        if out and len(out) <= 500:
            print(f"   ✅ {out}")
        return True
    except subprocess.TimeoutExpired:
        print(f"❌ Таймаут: {описание}")
        return False
    except Exception as e:
        print(f"❌ {описание}: {e}")
        return False


def _git_has_head() -> bool:
    r = _subprocess_git(["rev-parse", "--verify", "HEAD"], timeout=10)
    return r.returncode == 0


def _verify_head(описание: str = "HEAD") -> bool:
    if not _git_has_head():
        print(f"❌ {описание}: ref HEAD не существует")
        return False
    r = _subprocess_git(["rev-parse", "HEAD"], timeout=10)
    if r.returncode == 0:
        sha = (r.stdout or "").strip()
        if sha:
            print(f"   ✅ {описание}: {sha[:12]}")
            return True
    print(f"❌ {описание}: не удалось прочитать HEAD")
    return False


def _ensure_git_user_config() -> bool:
    """Локальный user.name / user.email для первого коммита в репозитории."""
    defaults = {
        "user.email": "deploy@bot.local",
        "user.name": "Bot Deploy",
    }
    for key, default in defaults.items():
        r = _subprocess_git(["config", "--local", key], timeout=10)
        if r.returncode == 0 and (r.stdout or "").strip():
            continue
        if not _run_git(
            _git_cmd("config", "--local", key, default),
            f"Настройка git {key}",
        ):
            return False
    return True


def _create_commit(msg: str) -> bool:
    """Создать коммит и убедиться, что HEAD существует."""
    if not _ensure_git_user_config():
        return False

    r = _subprocess_git(["commit", "-m", msg], timeout=120)
    if r.returncode == 0:
        return _verify_head("Коммит создан")

    combined = ((r.stderr or "") + (r.stdout or "")).strip()
    lower = combined.lower()
    nothing_to_commit = (
        "nothing to commit" in lower
        or "no changes added to commit" in lower
    )

    if nothing_to_commit:
        if _git_has_head():
            print("ℹ️ Нет изменений для коммита, используем существующий HEAD")
            return _verify_head("Существующий HEAD")
        print("ℹ️ Нет изменений, создаём пустой начальный коммит...")
        r_empty = _subprocess_git(["commit", "--allow-empty", "-m", msg], timeout=120)
        if r_empty.returncode == 0:
            return _verify_head("Пустой коммит создан")
        err = (r_empty.stderr or r_empty.stdout or "").strip()
        print("❌ Не удалось создать пустой коммит")
        if err:
            print(f"   STDERR: {err[:500]}")
        return False

    print("❌ Не удалось создать коммит")
    if combined:
        print(f"   STDERR: {combined[:500]}")
    return False


def _subprocess_git(args: List[str], **kwargs):
    """subprocess.run с полным путём к git."""
    full_args = _git_cmd(*args)
    return subprocess.run(
        full_args,
        cwd=kwargs.pop("cwd", БАЗОВАЯ_ДИРЕКТОРИЯ),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=kwargs.pop("env", _git_env()),
        **kwargs,
    )


def это_git_репозиторий():
    git_dir = БАЗОВАЯ_ДИРЕКТОРИЯ / ".git"
    return git_dir.exists() and git_dir.is_dir()


def инициализировать_git_если_нужно():
    if это_git_репозиторий():
        return True
    print("ℹ️ Локальный git-репозиторий не найден. Инициализирую...")
    if not _run_git(["git", "init"], "Инициализация git"):
        return False
    if not _run_git(["git", "checkout", "-B", BRANCH_NAME], f"Создание ветки {BRANCH_NAME}"):
        return False
    return True


def _версии_из_тегов(tag_names: List[str]) -> tuple:
    """Максимальная версия vMAJOR.MINOR из списка имён тегов."""
    best = (1, 0)
    for name in tag_names:
        m = re.search(r"v?(\d+)\.(\d+)", name.strip())
        if m:
            major, minor = int(m.group(1)), int(m.group(2))
            if (major, minor) > best:
                best = (major, minor)
    return best


def получить_текущую_версию():
    try:
        r = _subprocess_git(["tag", "-l", "v*"], timeout=15)
        if r.returncode == 0 and (r.stdout or "").strip():
            tags = [ln.strip() for ln in r.stdout.splitlines() if ln.strip()]
            if tags:
                return _версии_из_тегов(tags)
        r = _subprocess_git(["ls-remote", "--tags", REMOTE_URL], timeout=30)
        if r.returncode == 0 and r.stdout:
            tags = []
            for line in r.stdout.splitlines():
                parts = line.split("refs/tags/")
                if len(parts) > 1:
                    tags.append(parts[-1].replace("^{}", ""))
            if tags:
                return _версии_из_тегов(tags)
    except Exception:
        pass
    return 1, 0


def увеличить_версию(max_attempts=20):
    major, minor = получить_текущую_версию()
    for attempt in range(max_attempts):
        minor += 1
        tag = f"v{major}.{minor}"
        try:
            exists = _subprocess_git(["tag", "-l", tag], timeout=10)
            if exists.returncode == 0 and (exists.stdout or "").strip() == tag:
                print(f"⚠️ Тег {tag} уже существует (попытка {attempt + 1}/{max_attempts})")
                continue

            create = _subprocess_git(["tag", tag], timeout=10)
            if create.returncode != 0:
                err = (create.stderr or create.stdout or "неизвестная ошибка").strip()
                print(f"⚠️ Тег {tag} (попытка {attempt + 1}/{max_attempts}): {err[:300]}")
                continue
            print(f"✅ Версия: {tag}")
            return major, minor
        except Exception as e:
            print(f"⚠️ Тег {tag} (попытка {attempt + 1}/{max_attempts}): {e}")
    return major, minor


def определить_ветку_удаленного():
    try:
        r = _subprocess_git(["ls-remote", "--heads", REMOTE_URL], timeout=30)
        if r.returncode == 0 and r.stdout.strip():
            for line in r.stdout.strip().split("\n"):
                if "refs/heads/main" in line:
                    return "main"
                if "refs/heads/master" in line:
                    return "master"
            first = r.stdout.strip().split("\n")[0].split("refs/heads/")[-1]
            return first
    except Exception:
        pass
    return "main"


def настроить_remote():
    try:
        r = _subprocess_git(["remote", "get-url", REMOTE_NAME], timeout=10)
        if r.returncode == 0:
            if r.stdout.strip() != REMOTE_URL:
                _run_git(
                    ["git", "remote", "set-url", REMOTE_NAME, REMOTE_URL],
                    f"Обновление URL remote {REMOTE_NAME}",
                )
            return True
        _run_git(
            ["git", "remote", "add", REMOTE_NAME, REMOTE_URL],
            f"Добавление remote {REMOTE_NAME}",
        )
        return True
    except Exception as e:
        print(f"⚠️ Remote: {e}")
        return True


def _удалённая_ветка_существует(remote_branch: str) -> bool:
    """Проверить, есть ли ветка на remote (репозиторий не пустой)."""
    try:
        r = _subprocess_git(
            ["ls-remote", "--heads", REMOTE_NAME, remote_branch],
            timeout=30,
        )
        return r.returncode == 0 and bool((r.stdout or "").strip())
    except Exception:
        return False


def синхронизировать_с_удалённой_веткой(remote_branch: str) -> bool:
    """
    fetch + выровнять историю с origin/main, сохранив файлы на диске.
    Пустой remote (первый деплой) — пропускаем синхронизацию.
    """
    if not _удалённая_ветка_существует(remote_branch):
        print(
            f"ℹ️ Репозиторий пуст или ветка {remote_branch} отсутствует — "
            "будет выполнен первый push"
        )
        return True

    if not _run_git(
        _git_cmd("fetch", REMOTE_NAME, remote_branch),
        f"Загрузка ветки {REMOTE_NAME}/{remote_branch}",
        timeout=180,
    ):
        return False
    _run_git(
        _git_cmd("fetch", REMOTE_NAME, "--tags", "--force"),
        "Обновление тегов версий с remote",
        timeout=120,
        ignore_errors=True,
    )

    ref = f"{REMOTE_NAME}/{remote_branch}"
    r = _subprocess_git(["rev-parse", "--verify", ref], timeout=10)
    if r.returncode != 0:
        print(f"ℹ️ Удалённая ветка {ref} ещё не существует — первый push")
        return True

    remote_sha = (r.stdout or "").strip()
    local_r = _subprocess_git(["rev-parse", "HEAD"], timeout=10)
    local_sha = (local_r.stdout or "").strip() if local_r.returncode == 0 else ""

    if local_sha == remote_sha:
        print(f"✅ Локальная ветка совпадает с {ref}")
        return True

    mb = _subprocess_git(["merge-base", "HEAD", ref], timeout=10)
    unrelated = mb.returncode != 0 or not (mb.stdout or "").strip()

    if unrelated:
        print(
            f"ℹ️ Локальная история не связана с {ref} "
            f"(часто после git init). Выравниваем на удалённую ветку…"
        )
    else:
        ahead_behind = _subprocess_git(
            ["rev-list", "--left-right", "--count", f"HEAD...{ref}"],
            timeout=10,
        )
        counts = (ahead_behind.stdout or "0\t0").strip().split()
        ahead = int(counts[0]) if len(counts) > 0 else 0
        behind = int(counts[1]) if len(counts) > 1 else 0
        if behind and not ahead:
            print(f"ℹ️ Локально отстаём на {behind} коммит(ов), подтягиваем {ref}…")
        elif ahead and not behind:
            print(f"ℹ️ Локально впереди на {ahead} коммит(ов)")
            return True
        else:
            print(
                f"ℹ️ Истории разошлись (локально +{ahead} / −{behind}), "
                f"синхронизируем с {ref}…"
            )

    if not _run_git(
        _git_cmd("reset", "--mixed", ref),
        f"База коммита = {ref}, файлы проекта на диске сохранены",
    ):
        return False

    return True


def push_с_повтором(remote_branch: str, timeout: int = 600) -> bool:
    """Push; при rejected — fetch, reset, повторный коммит и push."""
    refspec = f"{BRANCH_NAME}:{remote_branch}"
    if _run_git(
        _git_cmd("push", "-u", REMOTE_NAME, refspec),
        f"Push в {REMOTE_NAME}/{remote_branch}",
        timeout=timeout,
    ):
        return True

    combined = ""
    print("⚠️ Push отклонён (remote впереди или несовместимая история). Повторная синхронизация…")
    if not синхронизировать_с_удалённой_веткой(remote_branch):
        return False
    if not _run_git(
        _git_cmd("add", "-A", "."),
        "Повторное добавление файлов после синхронизации",
    ):
        return False
    if not исключить_лишнее_из_индекса():
        return False
    major, minor = получить_текущую_версию()
    msg = f"Деплой V {major}.{minor + 1}: полная синхронизация проекта"
    if not _create_commit(msg):
        return False
    return _run_git(
        _git_cmd("push", "-u", REMOTE_NAME, refspec),
        f"Повторный push в {REMOTE_NAME}/{remote_branch}",
        timeout=timeout,
    )


def исключить_лишнее_из_индекса():
    if not ИСКЛЮЧИТЬ_ИЗ_PUSH:
        return True
    ok = True
    for path in ИСКЛЮЧИТЬ_ИЗ_PUSH:
        if not _run_git(
            ["git", "rm", "-r", "--cached", "--ignore-unmatch", path],
            f"Исключение из индекса: {path}",
            ignore_errors=True,
        ):
            ok = False
    # Demo-кошелёк должен ехать с деплоем — иначе Timeweb поднимает пустой счёт.
    for name in ("данные/демо-счёт.json", "данные/демо-счёт-откат.json"):
        if (БАЗОВАЯ_ДИРЕКТОРИЯ / name).is_file():
            if not _run_git(
                ["git", "add", "-f", name],
                f"Оставляем в деплое: {name}",
                ignore_errors=True,
            ):
                ok = False
    return ok


def автоматический_push():
    print("=" * 60)
    print("🚀 ДЕПЛОЙ ПРОЕКТА В GITHUB ДЛЯ TIMEWEB")
    print("=" * 60)
    print(f"📁 Корень: {БАЗОВАЯ_ДИРЕКТОРИЯ}")
    print(f"📤 Remote: {REMOTE_URL}")
    print("📦 Режим: backend (без фронтенд/web/) → Dockerfile для Timeweb")
    if ИСКЛЮЧИТЬ_ИЗ_PUSH:
        print(f"🚫 Исключаем из push: {', '.join(ИСКЛЮЧИТЬ_ИЗ_PUSH)}")
    print("📌 Demo-кошелёк (данные/демо-счёт.json) едет с деплоем — статистика не сбрасывается")
    print()

    if not инициализировать_git_если_нужно():
        print("❌ Не удалось подготовить локальный git")
        return

    if not настроить_remote():
        print("❌ Не удалось настроить remote")
        return
    remote_branch = определить_ветку_удаленного()
    print(f"✅ Ветка удалённого репозитория: {remote_branch}\n")

    if not синхронизировать_с_удалённой_веткой(remote_branch):
        print("❌ Не удалось синхронизироваться с удалённым репозиторием")
        return

    r = _subprocess_git(["rev-parse", "--abbrev-ref", "HEAD"], timeout=10)
    current_branch = (r.stdout or "main").strip() or "main"

    if current_branch != BRANCH_NAME:
        if not _run_git(
            ["git", "checkout", "-B", BRANCH_NAME],
            f"Переключение на ветку {BRANCH_NAME}",
        ):
            print(f"❌ Не удалось переключиться на ветку {BRANCH_NAME}")
            return

    if not _run_git(
        _git_cmd("add", "-A", "."),
        "Добавление всех файлов проекта",
    ):
        print("❌ Не удалось добавить файлы")
        return

    if not исключить_лишнее_из_индекса():
        print("❌ Не удалось исключить лишние пути из индекса")
        return

    major, minor = получить_текущую_версию()
    next_major, next_minor = major, minor + 1
    версия = f"V {next_major}.{next_minor}"

    msg = f"Деплой {версия}: полная синхронизация проекта"
    if not _create_commit(msg):
        print("❌ Прерывание: коммит не создан, теги и push не выполняются")
        return

    major, minor = увеличить_версию()
    версия = f"V {major}.{minor}"

    print("📋 Отправка в GitHub-репозиторий...")
    if not push_с_повтором(remote_branch, timeout=600):
        print("❌ Не удалось отправить изменения")
        return

    tag = f"v{major}.{minor}"
    _run_git(
        _git_cmd("push", REMOTE_NAME, tag),
        f"Отправка тега {tag}",
        timeout=60,
        ignore_errors=True,
    )

    print()
    print("=" * 60)
    print(f"✅ Готово. Репозиторий обновлён до {версия}")
    print(f"   Timeweb: сборка по Dockerfile в {REMOTE_URL.replace('.git', '')}")
    print("=" * 60)


def _verify_git_version() -> bool:
    git_path = _ensure_git_executable()
    try:
        r = _subprocess_git(["--version"], timeout=10)
        if r.returncode == 0:
            version = (r.stdout or "").strip()
            print(f"✅ Git: {git_path}")
            if version:
                print(f"   {version}")
            return True
        print(f"❌ Git не отвечает: {(r.stderr or r.stdout or '').strip()}")
        return False
    except Exception as e:
        print(f"❌ Не удалось выполнить git --version: {e}")
        return False


if __name__ == "__main__":
    if sys.platform == "win32":
        import io
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")
    print("git_auto_push.py — автопуш backend-проекта в GitHub\n")
    if not _verify_git_version():
        sys.exit(1)
    try:
        автоматический_push()
    except KeyboardInterrupt:
        print("\n⚠️ Прервано пользователем")
        sys.exit(1)
    except Exception as e:
        print(f"\n❌ Ошибка: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
