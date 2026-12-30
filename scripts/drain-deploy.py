"""Linux native service: gate a synchronous switch, health check and rollback."""
import argparse
import fcntl
import os
from pathlib import Path
import subprocess
import time
import uuid


def idle(root, work):
    # No lock inode means no holder. Workers never remove provider.lock.
    try:
        fd = os.open(root / work / 'provider.lock', os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return True
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False
    finally:
        os.close(fd)


def drain(root, pid, timeout, command):
    marker = root / '.deployment-drain'
    nonce = uuid.uuid4().hex
    ack = root / f'.deployment-drain.{nonce}.{pid}'
    deadline = time.monotonic() + timeout
    with marker.open('x') as stream:
        stream.write(f"{nonce}.{pid}")
        os.fchmod(stream.fileno(), 0o644)
    try:
        while time.monotonic() < deadline:
            if ack.exists() and all(idle(root, work) for work in ('biliup_work', 'cloud189_work')):
                # Keep the gate through restart and any rollback. Never signal a worker.
                return subprocess.run(command).returncode
            time.sleep(0.1)
        raise SystemExit('排空超时，已取消部署。未执行切版或重启，队列将恢复。')
    finally:
        marker.unlink()
        ack.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--timeout', type=int, default=1800)
    parser.add_argument('downloads', type=Path)
    parser.add_argument('unit')
    parser.add_argument('command', nargs='+')
    args = parser.parse_args()
    pid = int(subprocess.check_output(['systemctl', 'show', '-p', 'MainPID', '--value', '--', args.unit]))
    if pid <= 0:
        parser.error('服务未运行，无法确认排空')
    raise SystemExit(drain(args.downloads.resolve(strict=True), pid, args.timeout, args.command))
