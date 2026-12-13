ARG ANALYZER_BASE=cockpit-direct:dev
FROM ${ANALYZER_BASE}
ENTRYPOINT ["/bin/sh", "-ec", "/bin/sh /opt/cockpit/run.sh \"$@\"; read -r peak < /sys/fs/cgroup/memory.peak; printf '\\ncockpit-memory-peak=%s\\n' \"$peak\"", "cockpit-performance"]
