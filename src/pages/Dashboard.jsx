import React, { useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, useAsync, useApp, useChanged, Status, fmtAgo, fmtDateTime, plural, useAction, useCan, KIND, Empty } from '../ui.jsx';

export default function Dashboard() {
  const { go, info } = useApp();
  const can = useCan();
  const { data: d, reload } = useAsync(() => api('dashboard.get'), []);
  useChanged(useCallback(() => reload().catch(() => {}), [reload]));
  const [run, busy] = useAction();
  if (!d) return null;
  const open = (d.alerts.byStatus.open || 0) + (d.alerts.byStatus.in_review || 0);
  const pending = d.alerts.byStatus.pending_approval || 0;
  const fresh = d.sources.filter((s) => s.state === 'fresh').length;
  const noLists = d.sources.every((s) => s.state === 'never');
  const maxBar = Math.max(1, ...d.months.map((m) => m.screened || 0));
  const hour = new Date().getHours();

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {info.user.display_name || 'there'}</h1>
          <div className="sub">
            {d.myQueue.toSignoff ? `${plural(d.myQueue.toSignoff, 'confirmed match', 'confirmed matches')} waiting for your sign-off. ` : ''}
            {d.myQueue.toApprove ? `${plural(d.myQueue.toApprove, 'decision')} waiting for your approval. ` : ''}
            {d.myQueue.assigned ? `${plural(d.myQueue.assigned, 'alert')} assigned to you${d.myQueue.overdue ? `, ${d.myQueue.overdue} overdue` : ''}. ` : ''}
            {!d.myQueue.toApprove && !d.myQueue.assigned && !d.myQueue.toSignoff ? 'Nothing is waiting for you personally.' : ''}
          </div>
        </div>
        {can('lists.update') && <button className="btn" disabled={busy} onClick={() => run(() => api('lists.update', {}), (r) => `Lists checked: ${r.filter((x) => !x.error).length} updated or unchanged, ${r.filter((x) => x.error).length} failed`).then(reload)}><RefreshCw size={15} /> Update all lists</button>}
        {can('screening.run') && <button className="btn primary" onClick={() => go('screening', { new: 1 })}>Screen parties now</button>}
      </div>

      {d.team && (d.team.unassigned + d.team.escalated + d.team.overdue > 0) && (
        <div className={`callout ${d.team.escalated || d.team.overdue ? 'warn' : ''} mb`}>
          <b>Team:</b> {[d.team.escalated && `${plural(d.team.escalated, 'case')} escalated to management`, d.team.unassigned && `${plural(d.team.unassigned, 'case')} not assigned`, d.team.overdue && `${d.team.overdue} overdue`].filter(Boolean).join(', ')}. <a href="#/team">Open Team</a>
        </div>
      )}
      {d.matching?.custom && (
        <div className="callout warn mb">
          <b>Customised matching settings are in use</b> – {plural(d.matching.changed.length, 'setting')} differ{d.matching.changed.length === 1 ? 's' : ''} from the recommendation ({d.matching.changed.slice(0, 3).map((c) => c.label.toLowerCase()).join('; ')}{d.matching.changed.length > 3 ? '…' : ''}). <a href="#/settings?tab=matching">Review the matching settings</a>
        </div>
      )}
      {noLists && (
        <div className="callout warn mb">
          <b>No sanctions lists are loaded yet.</b> Go to <a href="#/lists">Sanctions lists</a> and choose "Update all", or import list files you have downloaded. To learn the tool first, open the training workspace at the bottom of the side bar – it has fictional data and exercises.
        </div>
      )}

      <div className="figures">
        <div className="figure"><button onClick={() => go('review')}><div className="n" style={{ color: open + (d.review?.namechecks || 0) ? 'var(--review)' : undefined }}>{open + (d.review?.namechecks || 0)}</div><div className="l">Waiting for review</div></button><div className="d">{d.review?.namechecks ? `${d.review.namechecks} name check${d.review.namechecks === 1 ? '' : 's'} · ` : ''}{d.highPriority ? `${d.highPriority} high priority · ` : ''}oldest {d.alerts.oldestOpen ? fmtAgo(d.alerts.oldestOpen) : '—'}</div></div>
        <div className="figure"><button onClick={() => go('review', { stage: can('alerts.approve') ? 'mine' : 'approval' })}><div className="n">{pending}</div><div className="l">Awaiting second review</div></button><div className="d">Four-eyes {info.fourEyes ? 'required' : 'switched off'}</div></div>
        <div className="figure"><button onClick={() => go('populations')}><div className="n">{d.totals.subjects || 0}</div><div className="l">Parties under screening</div></button><div className="d">{d.totals.never ? `${d.totals.never} never screened` : 'All screened at least once'}</div></div>
        <div className="figure"><button onClick={() => go('populations', { result: 'match' })}><div className="n" style={{ color: d.totals.confirmed ? 'var(--match)' : undefined }}>{d.totals.confirmed || 0}</div><div className="l">Confirmed matches</div></button><div className="d">{d.totals.flagged - (d.totals.confirmed || 0) || 0} possible, under review</div></div>
        <div className="figure"><button onClick={() => go('lists')}><div className="n">{fresh}/{d.sources.length}</div><div className="l">Lists up to date</div></button><div className="d">Checked within {info.staleDays || 7} days</div></div>
      </div>

      <div className="dash">
        <div className="col gap-lg">
          <section className="panel">
            <div className="panel-head"><h3 className="grow">Sanctions lists</h3><a href="#/lists" className="small">Manage lists</a></div>
            <div className="panel-body freshness">
              {d.sources.map((s) => (
                <React.Fragment key={s.id}>
                  <span className="dot" style={{ background: s.state === 'fresh' ? 'var(--clear)' : s.state === 'never' ? 'var(--ink-3)' : s.state === 'stale' ? 'var(--review)' : 'var(--match)' }} />
                  <span>{s.name}{s.state === 'error' && <div className="small" style={{ color: 'var(--match)' }}>{s.last_error}</div>}</span>
                  <span className="muted right nowrap">{s.entry_count ? `${s.entry_count.toLocaleString()} entries` : 'not loaded'}</span>
                  <span className="muted right nowrap small">{fmtAgo(s.last_success_at || s.fetched_at)}</span>
                </React.Fragment>
              ))}
            </div>
          </section>

          <section className="panel flush">
            <div className="panel-head"><h3 className="grow">Recent screening runs</h3><a href="#/screening" className="small">All runs</a></div>
            <div className="panel-body">
              {d.runs.length ? (
                <table className="t"><thead><tr><th>Run</th><th>Type</th><th>Started</th><th className="num">Parties</th><th className="num">New alerts</th><th>Status</th></tr></thead>
                  <tbody>{d.runs.map((r) => (
                    <tr key={r.id} className="click" onClick={() => go('screening', { run: r.id })}>
                      <td>#{r.id} {r.label && <span className="muted">{r.label}</span>}</td><td>{KIND[r.kind] || r.kind}</td><td className="nowrap">{fmtDateTime(r.started_at)}</td>
                      <td className="num">{r.subjects_screened}</td><td className="num">{r.alerts_created}</td><td><Status value={r.status} /></td>
                    </tr>))}
                  </tbody></table>
              ) : <Empty title="No screenings yet">Import your vendors, staff or consultants and run the first screening.</Empty>}
            </div>
          </section>
        </div>

        <div className="col gap-lg">
          <section className="panel">
            <div className="panel-head"><h3 className="grow">Parties screened per month</h3><span className="legend"><span><i className="sq" style={{ background: 'var(--blue)' }} />Screened</span></span></div>
            <div className="panel-body">
              {d.months.length ? (
                <div className="bars" role="img" aria-label="Parties screened per month">
                  {d.months.map((m) => (
                    <div className="b" key={m.m} title={`${m.m}: ${m.screened} screened in ${m.runs} runs, ${m.alerts} new alerts`}>
                      <span className="small">{m.screened}</span>
                      <div className="bar" style={{ height: `${(80 * (m.screened || 0)) / maxBar}%` }} />
                      <span className="lab">{new Date(m.m + '-01').toLocaleDateString('en-GB', { month: 'short' })}</span>
                    </div>
                  ))}
                </div>
              ) : <p className="muted">No activity in the last six months.</p>}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head"><h3 className="grow">Scheduled screenings</h3><a href="#/screening?tab=schedules" className="small">Schedules</a></div>
            <div className="panel-body">
              {d.schedules.length ? d.schedules.map((s) => (
                <div key={s.id} className="row" style={{ padding: '4px 0' }}><span className="grow">{s.name}</span><span className="muted small">next {fmtDateTime(s.next_run_at)}</span></div>
              )) : <p className="muted">No recurring screening is set up. Monthly screening of all active parties is recommended.</p>}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head"><h3 className="grow">Latest list changes</h3></div>
            <div className="panel-body">
              {d.listChanges.length ? d.listChanges.map((v) => (
                <div key={v.id} className="row" style={{ padding: '4px 0' }}>
                  <span className="grow">{v.name}</span>
                  <span className="small"><span style={{ color: 'var(--clear)' }}>+{v.added}</span> · <span style={{ color: 'var(--review)' }}>~{v.changed}</span> · <span style={{ color: 'var(--match)' }}>−{v.removed}</span></span>
                  <span className="muted small nowrap">{fmtAgo(v.fetched_at)}</span>
                </div>
              )) : <p className="muted">No list versions yet.</p>}
            </div>
          </section>

          {d.quality?.length > 0 && (
            <section className="panel flush">
              <div className="panel-head"><h3 className="grow">Data completeness</h3></div>
              <div className="panel-body">
                <table className="t"><thead><tr><th>Population</th><th className="num">Records</th><th className="num">Birth date</th><th className="num">Country</th><th className="num">Reg. no.</th></tr></thead>
                  <tbody>{d.quality.map((q) => (
                    <tr key={q.id}><td>{q.name}</td><td className="num">{q.total}</td>
                      {[q.dob_pct, q.country_pct, q.reg_pct].map((p, i) => <td key={i} className="num" style={{ color: p == null ? undefined : p < 60 ? 'var(--match)' : p < 90 ? 'var(--review)' : 'var(--clear)' }}>{p == null ? '—' : `${p}%`}</td>)}
                    </tr>))}</tbody></table>
                <p className="small muted" style={{ padding: '8px 12px 0' }}>Birth dates, countries and registration numbers are what separate a namesake from a true match.</p>
              </div>
            </section>
          )}
          {d.retentionDue > 0 && <div className="callout warn"><b>{plural(d.retentionDue, 'record')}</b> passed the retention period. Review them under <a href="#/gdpr">Data protection</a>.</div>}
        </div>
      </div>
    </>
  );
}
