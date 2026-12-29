#!/usr/bin/env python3
import re
import subprocess
import sys

TARGET_IP = "192.0.2.3"
TARGET_PORT = "22"
TARGET = f"{TARGET_IP}:{TARGET_PORT}"


def find_pids():
    """Return a set of PIDs that have a TCP connection to TARGET."""
    try:
        netstat_out = subprocess.check_output(
            ["netstat", "-ano"], text=True, errors="ignore"
        )
    except Exception as exc:
        print(f"Failed to run netstat: {exc}")
        sys.exit(1)

    pids = set()
    for line in netstat_out.splitlines():
        # Lines of interest start with 'TCP'
        if not line.lstrip().startswith("TCP"):
            continue

        # Split on one or more whitespace characters
        parts = re.split(r"\s+", line.strip())
        # Expected: Proto  LocalAddr  ForeignAddr  State  PID
        if len(parts) < 5:
            continue

        foreign = parts[2]  # e.g. 192.0.2.2:22
        pid = parts[-1]  # PID column

        if foreign.endswith(TARGET) and pid.isdigit():
            pids.add(int(pid))

    return pids


def kill_pids(pids):
    """Force-terminate each PID in the provided set."""
    for pid in pids:
        print(f"Killing PID {pid} …")
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/F", "/T"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def main():
    pids = find_pids()
    if not pids:
        print(f"No active connections to {TARGET} found.")
        return
    kill_pids(pids)


if __name__ == "__main__":
    main()
