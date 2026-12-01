// Partner Conflict: Write Results to Contact
// Second HubSpot custom code action (Node.js 24)
// Runs right after the conflict check action.
//
// Inputs (add under "Properties to include in code",
// pick each one from the first Custom code action's outputs):
//   conflict_status   -> conflict_status
//   matched_company   -> matched_company
//   matched_ae_name   -> matched_ae_name
//   conflict_reason   -> conflict_reason
//   contact_id        -> contact property "Record ID"
//
// Secret: HUBSPOT_TOKEN (same service key, needs crm.objects.contacts.write)
//
// Outputs (add under "Data outputs", type String):
//   write_status

const axios = require('axios');

// ---- Contact property internal names ----
const PROPERTY_MAP = {
  conflict_status: 'conflict_status',
  matched_company: 'matched_company',
  matched_ae_name: 'matched_ae',
  conflict_reason: 'conflict_reason'
};
// -----------------------------------------

exports.main = async (event, callback) => {
  const api = axios.create({
    baseURL: 'https://api.hubapi.com',
    headers: { Authorization: `Bearer ${process.env.HUBSPOT_TOKEN}` }
  });

  // Read inputs whatever capitalisation was used in the action setup
  const inputs = {};
  Object.keys(event.inputFields || {}).forEach(k => {
    inputs[k.toLowerCase()] = event.inputFields[k];
  });

  // Build the contact update from the first action's outputs
  const properties = {};
  Object.keys(PROPERTY_MAP).forEach(outputName => {
    const value = inputs[outputName];
    properties[PROPERTY_MAP[outputName]] = value === undefined || value === null ? '' : String(value);
  });

  // Prefer the Record ID passed in as an input; fall back to the enrolled record
  let contactId = String(inputs.contact_id || inputs.hs_object_id || (event.object && event.object.objectId) || '');
  // Keep only the number, in case a value like "0-1/12345" is pasted in
  contactId = contactId.split('/').pop().replace(/\D/g, '');
  let writeStatus;

  if (!contactId || contactId === '0') {
    const result = { outputFields: { write_status: 'Failed: no contact ID received. Add Record ID as an input named contact_id.' } };
    if (typeof callback === 'function') callback(result);
    return result;
  }

  try {
    await api.patch(`/crm/v3/objects/contacts/${contactId}`, { properties });
    writeStatus = 'Saved';
  } catch (err) {
    let detail = err.message;
    if (err.response) {
      // Pull out just the readable error messages, one per line
      const raw = JSON.stringify(err.response.data || {});
      const messages = [...raw.matchAll(/\\?"message\\?":\\?"(.*?)\\?"/g)]
        .map(m => m[1].replace(/\\+"/g, '"'))
        .filter(m => !m.startsWith('['));
      detail = `${err.response.status}: ${messages.length ? messages.join(' | ') : raw}`;
    }
    writeStatus = `Failed: ${detail}`.slice(0, 500);
  }

  const result = { outputFields: { write_status: writeStatus } };
  // Node.js 24 reads the returned value; older runtimes use callback
  if (typeof callback === 'function') callback(result);
  return result;
};
