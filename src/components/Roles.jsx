// Role choice grouped by tier. Roles the signed-in person may not grant are shown but locked.
import React from 'react';
import { Lock } from 'lucide-react';
import { useApp } from '../ui.jsx';

export function grantableRoles(info) {
  return info.permissions.includes('users.manage') ? Object.keys(info.allRoles) : info.managerGrantable;
}

export function RoleChecklist({ value, onChange, lockedNote = 'Granted by an administrator' }) {
  const { info } = useApp();
  const allowed = grantableRoles(info);
  const tiers = Object.entries(info.tiers);
  return (
    <div className="role-tiers">
      {tiers.map(([tier, label]) => (
        <div key={tier} className="role-tier">
          <div className="role-tier-head">{label}</div>
          {Object.entries(info.allRoles).filter(([, r]) => r.tier === tier).map(([k, r]) => {
            const locked = !allowed.includes(k);
            return (
              <label key={k} className={`check ${locked ? 'locked' : ''}`}>
                <input type="checkbox" checked={value.includes(k)} disabled={locked} onChange={(e) => onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))} />
                <span><b>{r.label}</b>{locked && <span className="small muted"> <Lock size={11} style={{ verticalAlign: '-1px' }} /> {lockedNote}</span>}<br /><span className="small muted">{r.desc}</span></span>
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function RoleTags({ roles = [], delegations = [] }) {
  const { info } = useApp();
  const order = Object.keys(info.allRoles);
  const sorted = [...roles].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return (
    <>
      {sorted.map((r) => <span key={r} className={`tag ${info.allRoles[r]?.tier === 'leadership' ? 'lead' : ''}`}>{info.allRoles[r]?.label || r}</span>)}
      {delegations.map((d) => (
        <span key={`d${d.id}`} className="tag delegated" title={d.reason || ''}>{info.allRoles[d.role]?.label || d.role} until {new Date(d.ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
      ))}
    </>
  );
}
