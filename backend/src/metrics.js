const escape = (value) => String(value).replace(/[\\"\n]/g, (c) => (c === '\n' ? '\\n' : `\\${c}`));

/** Site state in the Prometheus text format. */
export function renderMetrics(sites, version) {
  const checked = sites.filter((s) => s.ok !== null);
  const label = (s) => `{site="${escape(s.name)}",url="${escape(s.url)}"}`;
  return [
    '# HELP radar_build_info Running version of the application.',
    '# TYPE radar_build_info gauge',
    `radar_build_info{version="${escape(version)}"} 1`,
    '# HELP radar_site_up Whether the last check succeeded.',
    '# TYPE radar_site_up gauge',
    ...checked.map((s) => `radar_site_up${label(s)} ${s.ok ? 1 : 0}`),
    '# HELP radar_site_response_seconds Duration of the last check.',
    '# TYPE radar_site_response_seconds gauge',
    ...checked.map((s) => `radar_site_response_seconds${label(s)} ${s.ms / 1000}`),
    '',
  ].join('\n');
}
