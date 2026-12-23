(() => {
  'use strict';

  const panel = document.getElementById('public-shows');
  if (!panel) return;
  const origin = 'https://djphelix.com';
  const timeZone = 'America/New_York';
  const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' });
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  const minute = 60_000;
  const fresh = (stamp, now) => now - stamp < 48 * 60 * minute && stamp - now <= 5 * minute;
  const toInstant = value => typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;

  let schedules = [];
  let loading = false;
  let lastView;

  // The DJ site has two public sources. Only the automated one has a freshness window.
  async function read(source, file) {
    try {
      const response = await fetch(origin + '/data/' + file, {
        credentials: 'omit', cache: 'no-cache', redirect: 'error', signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return null;
      const data = await response.json();
      if (data.schemaVersion !== 1 || data.timezone !== timeZone || !Array.isArray(data.publicEvents)) return null;
      const stamp = toInstant(data.generatedAt);
      if (source === 'feed' && !fresh(stamp, Date.now())) return null;

      const events = [];
      for (const entry of data.publicEvents) {
        if (!entry || typeof entry.id !== 'string' || !entry.id.trim() ||
            typeof entry.title !== 'string' || !entry.title.trim()) continue;
        const start = toInstant(entry.start);
        const end = entry.end === undefined ? null : toInstant(entry.end);
        if (!Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end < start))) continue;
        events.push({ source, id: entry.id.trim(), title: entry.title.trim(), start, end,
          venue: typeof entry.venue === 'string' ? entry.venue.trim() : '' });
      }
      return { source, stamp, events };
    } catch {
      return null;
    }
  }

  function render() {
    const now = Date.now();
    const active = schedules.filter(s => s && (s.source === 'site' || fresh(s.stamp, now)));
    const seen = new Set();
    const shows = active.flatMap(s => s.events).filter(show => {
      // Shows without end times expire at midnight in the venue's time zone.
      if (show.end !== null ? show.end <= now : show.start < now && day.format(show.start) !== day.format(now)) return false;
      const key = show.start + '|' + show.title.toLowerCase().replace(/\s+/g, ' ');
      const id = show.source + '|' + show.id;
      if (seen.has(key) || seen.has(id)) return false;
      seen.add(key);
      seen.add(id);
      return true;
    }).sort((a, b) => a.start - b.start).slice(0, 2);
    const view = JSON.stringify([active.length, shows]);
    if (view === lastView) return;
    lastView = view;
    if (!shows.length) {
      const note = document.createElement('p');
      note.textContent = active.length === 2 ? 'No upcoming public dates right now.' : 'See the full calendar for the latest dates.';
      panel.replaceChildren(note);
      return;
    }
    const list = document.createElement('ul');
    for (const show of shows) {
      const row = document.createElement('li');
      const date = document.createElement('time');
      date.dateTime = new Date(show.start).toISOString();
      date.textContent = day.format(show.start) + ' · ' + clock.format(show.start) +
        (show.end === null ? '' : '–' + clock.format(show.end)) + ' ET';
      const link = document.createElement('a');
      link.href = origin + '/events/details/?' + new URLSearchParams({ source: show.source, event: show.id });
      link.textContent = show.title;
      row.append(date, link);
      if (show.venue) row.append(show.venue);
      list.append(row);
    }
    panel.replaceChildren(list);
  }

  async function refresh() {
    if (loading || document.hidden) return;
    loading = true;
    schedules = await Promise.all([read('site', 'public-appearances.json'), read('feed', 'dj-public-calendar.json')]);
    loading = false;
    render();
  }

  refresh();
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 15 * minute);
  setInterval(() => { if (!document.hidden && schedules.length) render(); }, minute);
})();
