// Partner Lead Conflict Check
// HubSpot workflow custom code action (Node.js 24)
//
// Inputs (add under "Properties to include in code"):
//   email    -> contact Email
//   company  -> contact Company name
//
// Secret: HUBSPOT_TOKEN (HubSpot service key with read scopes)
//
// Outputs (add under "Data outputs", all type String):
//   conflict_status, matched_company, matched_company_id,
//   matched_ae_id, matched_ae_name, conflict_reason

const axios = require('axios');

// ---- Settings you can change ----
const LOOKBACK_DAYS = 90;

const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com',
  'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com', 'yandex.com'
];

const COMPANY_SUFFIXES = [
  'inc', 'incorporated', 'ltd', 'limited', 'llc', 'llp', 'plc', 'corp',
  'corporation', 'co', 'company', 'gmbh', 'ag', 'sa', 'srl', 'bv', 'pty', 'pvt'
];
// ---------------------------------

exports.main = async (event, callback) => {
  const api = axios.create({
    baseURL: 'https://api.hubapi.com',
    headers: { Authorization: `Bearer ${process.env.HUBSPOT_TOKEN}` }
  });

  // Read inputs whatever capitalisation or name was used in the action setup
  const inputs = {};
  Object.keys(event.inputFields || {}).forEach(k => {
    inputs[k.toLowerCase()] = event.inputFields[k];
  });
  const email = String(inputs.email || '').trim().toLowerCase();
  const companyName = String(inputs.company || inputs.company_name || inputs.companyname || '').trim();
  const domain = email.includes('@') ? email.split('@')[1].replace(/^www\./, '') : '';
  const cutoff = Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000;

  try {
    const companies = await findMatchingCompanies(api, domain, companyName);

    // No match at all (no conflict, partner gets it)
    if (companies.length === 0) {
      return finish(callback, {
        status: 'No Conflict',
        reason: `No matching company found in HubSpot (checked domain "${domain || 'none'}" and name "${companyName || 'none'}").`
      });
    }

    // Check 1: open deal on any matched company (conflict, AE keeps it)
    for (const company of companies) {
      const deal = await findOpenDeal(api, company.id);
      if (deal) {
        const aeId = deal.properties.hubspot_owner_id || company.properties.hubspot_owner_id || '';
        const aeName = await getOwnerName(api, aeId);
        return finish(callback, {
          status: 'Conflict',
          company,
          aeId,
          aeName,
          reason: `Open deal "${deal.properties.dealname}" owned by ${aeName}.`
        });
      }
    }

    // Check 2: meaningful activity in the lookback window (conflict, AE keeps it)
    for (const company of companies) {
      const activity = await findRecentActivity(api, company.id, cutoff);
      if (activity) {
        const aeId = company.properties.hubspot_owner_id || '';
        const aeName = await getOwnerName(api, aeId);
        return finish(callback, {
          status: 'Conflict',
          company,
          aeId,
          aeName,
          reason: `No open deal, but recent ${activity.type} on ${activity.date}. Account owner: ${aeName}.`
        });
      }
    }

    // Check 3: owned but dormant (no conflict, partner gets it)
    const owned = companies.find(c => c.properties.hubspot_owner_id);
    if (owned) {
      const aeId = owned.properties.hubspot_owner_id;
      const aeName = await getOwnerName(api, aeId);
      return finish(callback, {
        status: 'No Conflict',
        company: owned,
        aeId,
        aeName,
        reason: `Account owned by ${aeName}, but no open deal and no calls, meetings or email replies in the last ${LOOKBACK_DAYS} days.`
      });
    }

    // Matched, but nobody owns it and nothing is happening (no conflict)
    return finish(callback, {
      status: 'No Conflict',
      company: companies[0],
      reason: `Matched "${companies[0].properties.name}", but it has no owner, no open deal and no recent activity.`
    });

  } catch (err) {
    // Anything unexpected goes to a human instead of guessing
    const detail = err.response ? `${err.response.status} ${JSON.stringify(err.response.data)}` : err.message;
    return finish(callback, {
      status: 'Error',
      reason: `Conflict check failed: ${detail}`.slice(0, 500)
    });
  }
};

// ---------- Matching ----------

async function findMatchingCompanies(api, domain, companyName) {
  const found = new Map();
  const props = ['name', 'domain', 'hubspot_owner_id'];

  // Layer 1: same email domain (skip personal email providers)
  if (domain && !FREE_EMAIL_DOMAINS.includes(domain)) {
    const byDomain = await searchCompanies(api, [
      { propertyName: 'domain', operator: 'EQ', value: domain }
    ], props);
    byDomain.forEach(c => found.set(c.id, c));
  }

  // Layer 2: same company name after cleaning
  const cleaned = cleanName(companyName);
  if (cleaned) {
    const firstWord = cleaned.split(' ')[0];
    const candidates = await searchCompanies(api, [
      { propertyName: 'name', operator: 'CONTAINS_TOKEN', value: firstWord }
    ], props);
    candidates
      .filter(c => cleanName(c.properties.name) === cleaned)
      .forEach(c => found.set(c.id, c));
  }

  return [...found.values()];
}

function cleanName(name) {
  if (!name) return '';
  let words = name
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter(w => !COMPANY_SUFFIXES.includes(w));
  if (words[0] === 'the') words.shift();
  return words.join(' ');
}

async function searchCompanies(api, filters, properties) {
  const { data } = await api.post('/crm/v3/objects/companies/search', {
    filterGroups: [{ filters }],
    properties,
    limit: 100
  });
  return data.results || [];
}

// ---------- Open deals ----------

async function findOpenDeal(api, companyId) {
  const dealIds = await getAssociatedIds(api, 'companies', companyId, 'deals');
  if (dealIds.length === 0) return null;
  const deals = await batchRead(api, 'deals', dealIds, ['dealname', 'hs_is_closed', 'hubspot_owner_id']);
  return deals.find(d => d.properties.hs_is_closed !== 'true') || null;
}

// ---------- Meaningful activity ----------
// Counts: completed calls, meetings (past or upcoming in the window),
// and email REPLIES from the prospect. Outgoing emails are ignored on
// purpose, so sequence emails can never make an account look active.

async function findRecentActivity(api, companyId, cutoff) {
  const hits = [];

  const callIds = await getAssociatedIds(api, 'companies', companyId, 'calls');
  if (callIds.length) {
    const calls = await batchRead(api, 'calls', callIds, ['hs_timestamp', 'hs_call_status']);
    calls
      .filter(c => c.properties.hs_call_status === 'COMPLETED' && toMs(c.properties.hs_timestamp) >= cutoff)
      .forEach(c => hits.push({ type: 'call', ms: toMs(c.properties.hs_timestamp) }));
  }

  const meetingIds = await getAssociatedIds(api, 'companies', companyId, 'meetings');
  if (meetingIds.length) {
    const meetings = await batchRead(api, 'meetings', meetingIds, ['hs_timestamp']);
    meetings
      .filter(m => toMs(m.properties.hs_timestamp) >= cutoff)
      .forEach(m => hits.push({ type: 'meeting', ms: toMs(m.properties.hs_timestamp) }));
  }

  const emailIds = await getAssociatedIds(api, 'companies', companyId, 'emails');
  if (emailIds.length) {
    const emails = await batchRead(api, 'emails', emailIds, ['hs_timestamp', 'hs_email_direction']);
    emails
      .filter(e => e.properties.hs_email_direction === 'INCOMING_EMAIL' && toMs(e.properties.hs_timestamp) >= cutoff)
      .forEach(e => hits.push({ type: 'email reply from the prospect', ms: toMs(e.properties.hs_timestamp) }));
  }

  if (hits.length === 0) return null;
  const latest = hits.sort((a, b) => b.ms - a.ms)[0];
  return { type: latest.type, date: new Date(latest.ms).toISOString().slice(0, 10) };
}

function toMs(value) {
  if (!value) return 0;
  const n = Number(value);
  return Number.isNaN(n) ? Date.parse(value) || 0 : n;
}

// ---------- Helpers ----------

async function getAssociatedIds(api, fromType, fromId, toType) {
  const ids = [];
  let after;
  do {
    const { data } = await api.get(`/crm/v4/objects/${fromType}/${fromId}/associations/${toType}`, {
      params: { limit: 500, after }
    });
    (data.results || []).forEach(r => ids.push(String(r.toObjectId)));
    after = data.paging && data.paging.next ? data.paging.next.after : undefined;
  } while (after);
  return ids;
}

async function batchRead(api, objectType, ids, properties) {
  const results = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { data } = await api.post(`/crm/v3/objects/${objectType}/batch/read`, {
      inputs: chunk.map(id => ({ id })),
      properties
    });
    results.push(...(data.results || []));
  }
  return results;
}

async function getOwnerName(api, ownerId) {
  if (!ownerId) return 'Unassigned';
  try {
    const { data } = await api.get(`/crm/v3/owners/${ownerId}`);
    return `${data.firstName || ''} ${data.lastName || ''}`.trim() || data.email || `Owner ${ownerId}`;
  } catch (e) {
    return `Owner ${ownerId}`;
  }
}

function finish(callback, { status, company, aeId, aeName, reason }) {
  const result = {
    outputFields: {
      conflict_status: status,
      matched_company: company ? company.properties.name || '' : '',
      matched_company_id: company ? String(company.id) : '',
      matched_ae_id: aeId || '',
      matched_ae_name: aeName || '',
      conflict_reason: reason
    }
  };
  // Node.js 24 reads the returned value; older runtimes use callback
  if (typeof callback === 'function') callback(result);
  return result;
}
