ARG ANALYZER_BASE=cockpit-direct:dev
FROM ${ANALYZER_BASE}
ENTRYPOINT ["/bin/sh", "-ec", "if [ \"$1\" = self-test ]; then exec /bin/sh /opt/cockpit/run.sh \"$@\"; fi; if [ -f /workspace/mode ] && [ \"$(cat /workspace/mode)\" = failure ]; then exit 7; fi; exec sleep 100", "cockpit-test"]
