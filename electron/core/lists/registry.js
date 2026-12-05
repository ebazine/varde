// Built-in list sources. URLs are editable in the app because publishers move files.
import { nowIso } from '../db.js';
import { audit } from '../audit.js';

export const BUILTIN_SOURCES = [
  {
    id: 'un_sc', name: 'UN Security Council Consolidated List', issuer: 'United Nations', region: 'Multilateral',
    kind: 'sanctions', parser: 'un', url: 'https://scsanctions.un.org/resources/xml/en/consolidated.xml',
    description: 'All individuals and entities subject to UN Security Council sanctions measures. Binding on all UN member states.',
  },
  {
    id: 'eu_fsf', name: 'EU Consolidated Financial Sanctions List', issuer: 'European Union (FSF)', region: 'EU',
    kind: 'sanctions', parser: 'eu', url: 'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw',
    description: 'Persons, groups and entities subject to EU asset freezes (Financial Sanctions Files, XML 1.1). Directly applicable to Swedish authorities.',
  },
  {
    id: 'uk_fcdo', name: 'UK Sanctions List', issuer: 'United Kingdom (FCDO)', region: 'UK',
    kind: 'sanctions', parser: 'uk', url: 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml',
    description: 'Single source for all UK sanctions designations since the OFSI Consolidated List closed on 28 January 2026.',
  },
  {
    id: 'us_sdn', name: 'OFAC Specially Designated Nationals (SDN)', issuer: 'United States (OFAC)', region: 'US',
    kind: 'sanctions', parser: 'ofac', url: 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML',
    description: 'US Treasury SDN list: blocked individuals, entities, vessels and aircraft.',
  },
  {
    id: 'us_cons', name: 'OFAC Consolidated (non-SDN) Lists', issuer: 'United States (OFAC)', region: 'US',
    kind: 'sanctions', parser: 'ofac', url: 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/CONSOLIDATED.XML',
    description: 'OFAC non-SDN lists (SSI, FSE, NS-MBS, CAPTA, NS-CMIC, PLC).',
  },
  {
    id: 'au_dfat', name: 'Australia Consolidated List', issuer: 'Australia (DFAT)', region: 'Australia',
    kind: 'sanctions', parser: 'dfat', url: 'https://www.dfat.gov.au/sites/default/files/Australian_Sanctions_Consolidated_List.xlsx',
    page: 'https://www.dfat.gov.au/international-relations/security/sanctions/consolidated-list',
    linkPattern: /consolidated[^"'<>]*\.xlsx?(?:\?[^"'<>]*)?$/i,
    previousUrls: ['https://www.dfat.gov.au/sites/default/files/regulation8_consolidated.xlsx', 'https://www.dfat.gov.au/sites/default/files/regulation8_consolidated.xls'],
    description: 'Persons and entities subject to targeted financial sanctions under Australian law (UNSC and autonomous). If the download is refused, get the file from the DFAT page in your browser and use Import file – Excel 97–2003 (.xls), current Excel and CSV copies are accepted.',
  },
  {
    id: 'ca_sema', name: 'Canada Consolidated Autonomous Sanctions List', issuer: 'Canada (Global Affairs)', region: 'Canada',
    kind: 'sanctions', parser: 'canada', url: 'https://www.international.gc.ca/world-monde/assets/office_docs/international_relations-relations_internationales/sanctions/sema-lmes.xml',
    description: 'Individuals and entities listed under the Special Economic Measures Act and related regulations.',
  },
  {
    id: 'wb_debar', name: 'World Bank Debarred & Cross-Debarred Firms and Individuals', issuer: 'World Bank Group', region: 'Multilateral',
    kind: 'debarment', parser: 'worldbank',
    url: 'https://apigwext.worldbank.org/dvsvc/v1.0/json/APPLICATION/ADOBE_EXPRNCE_MGR/FIRM/SANCTIONED_FIRM',
    headers: { apikey: 'z9duUaFUiEUYSHs97CU38fcZO7ipOPvm' },
    description: 'Firms and individuals ineligible for World Bank-financed contracts, including cross-debarments from AfDB, ADB, EBRD and IDB. Uses the public data feed behind worldbank.org/debarr (key published on that page; update here if it changes).',
  },
  {
    id: 'os_sanctions', name: 'OpenSanctions – Consolidated Sanctions (aggregator)', issuer: 'OpenSanctions', region: 'Global',
    kind: 'sanctions', parser: 'opensanctions', url: 'https://data.opensanctions.org/datasets/latest/sanctions/targets.simple.csv', enabled: 0,
    license_note: 'CC BY-NC 4.0. Free for non-commercial use; check whether your organisation needs a data licence before enabling.',
    description: 'Aggregates 100+ national sanctions lists (incl. Switzerland, Japan, Ukraine, EU member states).',
  },
  {
    id: 'os_debarment', name: 'OpenSanctions – Debarred Companies and Individuals', issuer: 'OpenSanctions', region: 'Global',
    kind: 'debarment', parser: 'opensanctions', url: 'https://data.opensanctions.org/datasets/latest/debarment/targets.simple.csv', enabled: 0,
    license_note: 'CC BY-NC 4.0. Free for non-commercial use; check whether your organisation needs a data licence before enabling.',
    description: 'Debarment lists of AfDB, ADB, EBRD, IDB, World Bank and national procurement authorities.',
  },
];

export const builtinSource = (id) => BUILTIN_SOURCES.find((s) => s.id === id) || null;

export function seedSources(store) {
  store.tx(() => {
    for (const s of BUILTIN_SOURCES) {
      const exists = store.get('SELECT id, url, description FROM list_sources WHERE id = ?', s.id);
      if (exists) {
        // a publisher moved its file: follow the move unless the URL was changed by hand
        if (s.previousUrls?.includes(exists.url) && exists.url !== s.url) {
          store.update('list_sources', s.id, { url: s.url, description: s.description || exists.description, last_error: null }, 'id');
          audit(store, 'system', 'list.url_updated', 'list_source', s.id, { from: exists.url, to: s.url, reason: 'Publisher moved the file' });
        }
        continue;
      }
      store.insert('list_sources', {
        id: s.id, name: s.name, issuer: s.issuer, kind: s.kind, region: s.region, parser: s.parser, url: s.url,
        headers: s.headers ? JSON.stringify(s.headers) : null, enabled: s.enabled ?? 1, auto_update: 1, builtin: 1,
        license_note: s.license_note || null, description: s.description || null, created_at: nowIso(),
      });
    }
  });
}
