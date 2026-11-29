// Notion side: creates the Kairos databases under a page the user picks, then files
// events into them. Meetings, documents and notes land on the person's page as a timeline.
const { Client } = require('@notionhq/client');

const txt = (s) => [{ type: 'text', text: { content: String(s ?? '').slice(0, 1990) } }];
const opts = (names, colors) => ({ options: names.map((name, i) => ({ name, color: colors[i % colors.length] })) });

const PERSON = {
  Name: { title: {} },
  Phone: { phone_number: {} },
  'WhatsApp ID': { rich_text: {} },
  'Last Activity': { date: {} },
  'Meeting Request': { rich_text: {} },
  'Meeting Date': { date: {} },
  Documents: { number: { format: 'number' } },
  Added: { created_time: {} },
};

function schemas(contactsDs, productsDs) {
  return {
    contacts: { title: 'Contacts', emoji: '🐈‍⬛', properties: { ...PERSON, Tags: { multi_select: opts(['Lead', 'Customer', 'Supplier', 'Partner'], ['orange', 'green', 'blue', 'purple']) } } },
    employees: { title: 'Employees', emoji: '🧑‍💼', properties: { ...PERSON, Role: { rich_text: {} }, Department: { select: opts(['Sales', 'Operations', 'Finance', 'Support'], ['orange', 'blue', 'green', 'gray']) } } },
    products: {
      title: 'Products', emoji: '📦',
      properties: { Name: { title: {} }, Description: { rich_text: {} }, Price: { number: { format: 'number' } }, 'Product ID': { rich_text: {} }, 'Shared By': { rich_text: {} }, Added: { created_time: {} } },
    },
    orders: {
      title: 'Orders', emoji: '🧾',
      properties: {
        Order: { title: {} },
        Customer: { relation: { data_source_id: contactsDs, type: 'single_property', single_property: {} } },
        Products: { relation: { data_source_id: productsDs, type: 'single_property', single_property: {} } },
        Items: { rich_text: {} },
        Status: { select: opts(['New', 'Confirmed', 'Dispatched', 'Delivered', 'Cancelled'], ['orange', 'blue', 'purple', 'green', 'red']) },
        'Order Date': { date: {} },
        From: { rich_text: {} },
        'WhatsApp Order ID': { rich_text: {} },
        Amount: { number: { format: 'number' } },
        Due: { date: {} },
      },
    },
    invoices: {
      title: 'Invoices', emoji: '🧾',
      properties: {
        Invoice: { title: {} },
        'Invoice Number': { rich_text: {} },
        Supplier: { rich_text: {} },
        'Invoice Date': { date: {} },
        Subtotal: { number: { format: 'number' } },
        Tax: { number: { format: 'number' } },
        Total: { number: { format: 'number' } },
        Due: { date: {} },
        Customer: { relation: { data_source_id: contactsDs, type: 'single_property', single_property: {} } },
        Notes: { rich_text: {} },
      },
    },
  };
}

const client = (token) => new Client({ auth: token, timeoutMs: 30000 });

// Validates the token and lists pages the integration was shared with.
async function connect(token) {
  const n = client(token);
  const me = await n.users.me({});
  const res = await n.search({ filter: { property: 'object', value: 'page' }, page_size: 50 });
  const pages = res.results
    .filter((p) => p.parent?.type !== 'data_source_id' && p.parent?.type !== 'database_id') // real pages, not db rows
    .map((p) => {
      const t = Object.values(p.properties || {}).find((x) => x.type === 'title');
      return { id: p.id, title: t?.title?.map((r) => r.plain_text).join('') || 'Untitled', icon: p.icon?.emoji || null, top: p.parent?.type === 'workspace' };
    });
  return { workspace: me.bot?.workspace_name || 'Notion', pages };
}

const titleOf = (parts = []) => parts.map((part) => part.plain_text || part.text?.content || '').join('');

// Returns data sources the authorized Notion connection can see. Search includes each source's
// schema, so this stays one request per 100 results instead of retrieving every source separately.
async function listDatabases(token) {
  const n = client(token);
  const out = [];
  let cursor;
  do {
    const res = await n.search({ filter: { property: 'object', value: 'data_source' }, page_size: 100, start_cursor: cursor });
    for (const hit of res.results) {
      if (hit.in_trash || hit.archived) continue;
      // Search returns the full data source schema. Avoid a retrieve call per result; that made
      // the mapper take one network round trip for every database in a workspace.
      const dataSourceId = hit.id;
      const databaseId = hit.parent?.database_id || hit.parent?.databaseId || dataSourceId;
      const props = Object.entries(hit.properties || {}).map(([name, p]) => ({
        id: p.id, name, type: p.type,
        options: p[p.type]?.options?.map((o) => o.name) || [],
        relation: p.type === 'relation' ? { databaseId: p.relation?.database_id || null, dataSourceId: p.relation?.data_source_id || null } : null,
      }));
      out.push({
        id: databaseId,
        dataSourceId,
        title: titleOf(hit.title) || 'Untitled',
        url: `https://www.notion.so/${String(databaseId).replace(/-/g, '')}`,
        parent: hit.database_parent || hit.parent || null,
        properties: props,
      });
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

const PROPERTY_SCHEMA = {
  rich_text: () => ({ rich_text: {} }), number: () => ({ number: { format: 'number' } }),
  select: () => ({ select: { options: [] } }), multi_select: () => ({ multi_select: { options: [] } }),
  status: () => ({ status: { options: [] } }),
  date: () => ({ date: {} }), phone_number: () => ({ phone_number: {} }),
  checkbox: () => ({ checkbox: {} }), url: () => ({ url: {} }), email: () => ({ email: {} }),
};

async function addDataSourceProperty(token, { dataSourceId, name, type, relationDataSourceId }) {
  if (type === 'title' || !PROPERTY_SCHEMA[type] && type !== 'relation') throw new Error(`Kairos cannot add a ${type} property`);
  const notion = client(token);
  const schema = type === 'relation'
    ? relationDataSourceId ? { relation: { data_source_id: relationDataSourceId, type: 'single_property', single_property: {} } } : null
    : PROPERTY_SCHEMA[type]();
  if (!schema) throw new Error('Choose the related database before adding this relation');
  const result = await notion.dataSources.update({ data_source_id: dataSourceId, properties: { [name]: schema } });
  const property = result.properties?.[name];
  if (!property) throw new Error('Notion updated the database, but did not return the new property. Refresh the database list.');
  return { id: property.id, name, type: property.type };
}

const FIELD_TYPES = {
  title: new Set(['title']), name: new Set(['title', 'rich_text']),
  phone: new Set(['phone_number', 'rich_text']), whatsappId: new Set(['rich_text']),
  lastActivity: new Set(['date']), meetingRequest: new Set(['rich_text', 'title']), meetingDate: new Set(['date']),
  documentCount: new Set(['number']), role: new Set(['rich_text', 'select', 'status']), department: new Set(['select', 'status']),
  tags: new Set(['multi_select']), description: new Set(['rich_text', 'title']), price: new Set(['number']), productId: new Set(['rich_text', 'number']),
  sharedBy: new Set(['rich_text', 'title']), customer: new Set(['relation']), products: new Set(['relation']),
  items: new Set(['rich_text', 'title']), status: new Set(['select', 'status']), orderDate: new Set(['date']),
  from: new Set(['rich_text', 'title']), whatsappOrderId: new Set(['rich_text', 'number']), amount: new Set(['number']), due: new Set(['date']),
  invoiceNumber: new Set(['rich_text', 'number', 'title']), supplier: new Set(['rich_text', 'title']), invoiceDate: new Set(['date']),
  subtotal: new Set(['number']), tax: new Set(['number']), total: new Set(['number']), notes: new Set(['rich_text', 'title']),
};

function validateMappings(databases, config) {
  const bySource = new Map(databases.map((db) => [db.dataSourceId, db]));
  const destinations = config?.destinations || {};
  const fields = config?.fields || {};
  for (const [entity, target] of Object.entries(destinations)) {
    if (!target?.dataSourceId || !bySource.has(target.dataSourceId)) throw new Error(`Choose an available Notion database for ${entity}`);
    const db = bySource.get(target.dataSourceId);
    const chosen = fields[entity] || {};
    const selectedProperties = Object.entries(chosen).filter(([, propertyId]) => propertyId).map(([, propertyId]) => propertyId);
    if (new Set(selectedProperties).size !== selectedProperties.length) throw new Error(`Each ${entity} field must map to a different Notion property`);
    for (const [field, propertyId] of Object.entries(chosen)) {
      if (!propertyId) continue;
      const property = db.properties.find((p) => p.id === propertyId);
      if (!property) throw new Error(`The mapped ${field} property is missing from ${db.title}`);
      const expected = FIELD_TYPES[field];
      if (expected && !expected.has(property.type)) throw new Error(`${property.name} cannot store ${field} values`);
      if (field === 'customer' && destinations.contacts) {
        const contactTarget = bySource.get(destinations.contacts.dataSourceId);
        const relationMatches = property.relation?.dataSourceId === contactTarget?.dataSourceId || property.relation?.databaseId === contactTarget?.id;
        if (property.relation && !relationMatches) throw new Error(`${property.name} must relate to the selected Contacts database`);
      }
    }
    const title = db.properties.find((p) => p.type === 'title');
    if (!title) throw new Error(`${db.title} has no title property`);
    const titleField = entity === 'contacts' || entity === 'employees' ? 'name' : 'title';
    if (chosen[titleField] !== title.id) throw new Error(`${db.title} needs its title property mapped to ${titleField}`);
  }
  return { destinations: Object.fromEntries(Object.entries(destinations).map(([entity, target]) => {
    const db = bySource.get(target.dataSourceId);
    return [entity, { id: db.id, databaseId: db.id, dataSourceId: db.dataSourceId, title: db.title, url: db.url, properties: db.properties }];
  })), fields };
}

async function children(n, blockId) {
  const out = [];
  let cursor;
  do {
    const r = await n.blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

// Where Kairos lives: a shared page called "Kairos" is used as-is; otherwise a "Kairos" page is
// made inside the first top-level page the integration can see.
function pickParent(pages) {
  return pages.find((p) => p.title.trim().toLowerCase() === 'kairos') || pages.find((p) => p.top) || pages[0];
}

// Idempotent: finds or creates the Kairos page and its recommended databases, adds missing columns,
// and recreates a database the user deleted. Safe to run on every boot.
async function ensure(token, parent, { useParentAsHome = false } = {}) {
  const n = client(token);
  let home = parent;
  if (!useParentAsHome && parent.title.trim().toLowerCase() !== 'kairos') {
    const existing = (await children(n, parent.id)).find((b) => b.type === 'child_page' && b.child_page.title === 'Kairos');
    home = existing
      ? { id: existing.id }
      : await n.pages.create({
          parent: { type: 'page_id', page_id: parent.id },
          icon: { type: 'emoji', emoji: '🐈‍⬛' },
          properties: { title: { title: txt('Kairos') } },
          children: [{ type: 'callout', callout: { icon: { type: 'emoji', emoji: '🐾' }, color: 'orange_background', rich_text: txt('Kairos files WhatsApp contacts, employees, products, orders, and invoices here. You can customize this page and its databases any time.') } }],
        });
  }
  const homePage = await n.pages.retrieve({ page_id: home.id });

  const found = {};
  for (const b of await children(n, home.id)) if (b.type === 'child_database') found[b.child_database.title] ??= b.id;

  const dbs = {};
  const want = async (key, s) => {
    if (found[s.title]) {
      const db = await n.databases.retrieve({ database_id: found[s.title] });
      if (!db.in_trash && !db.archived) {
        const ds = db.data_sources[0].id;
        await n.dataSources.update({ data_source_id: ds, properties: s.properties }); // adds missing columns
        return (dbs[key] = { db: db.id, ds, url: db.url });
      }
    }
    const db = await n.databases.create({
      parent: { type: 'page_id', page_id: home.id },
      title: txt(s.title),
      icon: { type: 'emoji', emoji: s.emoji },
      initial_data_source: { properties: s.properties },
    });
    dbs[key] = { db: db.id, ds: db.data_sources[0].id, url: db.url };
  };
  const base = schemas();
  await want('contacts', base.contacts);
  await want('employees', base.employees);
  await want('products', base.products);
  await want('orders', schemas(dbs.contacts.ds, dbs.products.ds).orders); // relations need the ids above
  await want('invoices', schemas(dbs.contacts.ds).invoices);
  return { homeId: home.id, homeUrl: homePage.url, dbs };
}

async function createFreshSetup(token, parentPage, title) {
  const n = client(token);
  const page = await n.pages.create({
    parent: { type: 'page_id', page_id: parentPage.id },
    icon: { type: 'emoji', emoji: '🐈‍⬛' },
    properties: { title: { title: txt(title) } },
    children: [{ type: 'callout', callout: { icon: { type: 'emoji', emoji: '🧪' }, color: 'orange_background', rich_text: txt('Isolated Kairos setup. Its databases are separate from other Kairos or personal databases in this workspace.') } }],
  });
  const setup = await ensure(token, { id: page.id, title, top: false, useParentAsHome: true }, { useParentAsHome: true });
  return { ...setup, title, url: page.url };
}

function createLogger(getCfg, saveCfg) {
  const n = () => client(getCfg().notion.token);
  const dbs = () => getCfg().notion.dbs;
  const mapped = () => !!getCfg().notion?.mapping;
  const destination = (entity) => getCfg().notion?.mapping?.destinations?.[entity] || dbs()?.[entity];
  const property = (entity, field) => {
    const dest = destination(entity);
    const id = getCfg().notion?.mapping?.fields?.[entity]?.[field];
    return id && dest?.properties?.find((p) => p.id === id);
  };
  function valueFor(p, value) {
    if (!p || value === undefined) return null;
    switch (p.type) {
      case 'title': return { title: txt(value) };
      case 'rich_text': return { rich_text: txt(value) };
      case 'phone_number': return { phone_number: value == null ? null : String(value) };
      case 'number': return { number: value == null || value === '' ? null : Number(value) };
      case 'date': return { date: value == null ? null : { start: String(value) } };
      case 'select': return { select: value == null ? null : { name: String(value) } };
      case 'status': return { status: value == null ? null : { name: String(value) } };
      case 'multi_select': return { multi_select: (Array.isArray(value) ? value : [value]).filter(Boolean).map((name) => ({ name: String(name) })) };
      case 'relation': return { relation: value ? [{ id: value }] : [] };
      case 'url': return { url: value || null };
      case 'email': return { email: value || null };
      case 'checkbox': return { checkbox: !!value };
      default: return null;
    }
  }
  function mappedProperties(entity, values) {
    const out = {};
    for (const [field, value] of Object.entries(values)) {
      const p = property(entity, field);
      const body = valueFor(p, value);
      if (body) out[p.id] = body;
    }
    return out;
  }
  const today = () => new Date().toISOString();

  async function person(chatId, info) {
    const cfg = getCfg();
    const db = info.role === 'employee' ? 'employees' : 'contacts';
    const known = cfg.people[chatId];
    if (known && known.db === db) return known;
    if (known) {
      // Role changed: move the page (timeline included) between Contacts and Employees.
      const target = destination(db);
      const moved = await n().pages.move({ page_id: known.pageId, parent: { type: 'data_source_id', data_source_id: target.dataSourceId || target.ds } });
      await n().pages.update({ page_id: known.pageId, icon: { type: 'emoji', emoji: db === 'employees' ? '🧑‍💼' : '👤' } });
      Object.assign(known, { db, url: moved.url || known.url });
      saveCfg();
      return known;
    }
    const page = await n().pages.create({
      parent: { type: 'data_source_id', data_source_id: destination(db).dataSourceId || destination(db).ds },
      icon: { type: 'emoji', emoji: db === 'employees' ? '🧑‍💼' : '👤' },
      properties: mapped() ? mappedProperties(db, {
        name: info.name || info.number || chatId,
        phone: info.number ? '+' + String(info.number).replace(/\D/g, '') : undefined,
        whatsappId: chatId, lastActivity: today(), documentCount: 0,
      }) : {
        Name: { title: txt(info.name || info.number || chatId) },
        ...(info.number ? { Phone: { phone_number: '+' + String(info.number).replace(/\D/g, '') } } : {}),
        'WhatsApp ID': { rich_text: txt(chatId) },
        'Last Activity': { date: { start: today() } },
        Documents: { number: 0 },
      },
    });
    cfg.people[chatId] = { pageId: page.id, db, url: page.url, docs: 0 };
    saveCfg();
    return cfg.people[chatId];
  }

  const stamp = () => new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const callout = (emoji, text, color) => ({ type: 'callout', callout: { rich_text: txt(text), icon: { type: 'emoji', emoji }, color } });
  // Returns the new blocks as undo entries, so a wrongly-filed item can be taken back out.
  const append = async (pageId, children) => (await n().blocks.children.append({ block_id: pageId, children })).results.map((b) => ({ block: b.id }));
  const touch = (pageId, extra = {}) => n().pages.update({ page_id: pageId, properties: { 'Last Activity': { date: { start: today() } }, ...extra } });
  const touchPerson = async (p, fields = {}) => {
    const properties = mapped() ? mappedProperties(p.db, { lastActivity: today(), ...fields })
      : { 'Last Activity': { date: { start: today() } }, ...fields };
    if (Object.keys(properties).length) return n().pages.update({ page_id: p.pageId, properties });
  };

  return {
    person,

    async meeting(chatId, info, ev) {
      const p = await person(chatId, info);
      const when = ev.when ? ` — ${ev.when.replace('T', ' ').slice(0, 16)}` : '';
      const undo = await append(p.pageId, [{ type: 'to_do', to_do: { rich_text: txt(`📅 Meeting request${when}: "${ev.title}" · ${stamp()}`), checked: false } }]);
      if (mapped()) await touchPerson(p, { meetingRequest: ev.title, ...(ev.when ? { meetingDate: ev.when } : {}) });
      else await touch(p.pageId, { 'Meeting Request': { rich_text: txt(ev.title) }, ...(ev.when ? { 'Meeting Date': { date: { start: ev.when } } } : {}) });
      return { url: p.url, undo };
    },

    async important(chatId, info, ev) {
      const p = await person(chatId, info);
      const undo = await append(p.pageId, [callout('💬', `${ev.title} · ${stamp()}`, 'gray_background')]);
      await touchPerson(p);
      return { url: p.url, undo };
    },

    async document(chatId, info, ev, file) {
      const p = await person(chatId, info);
      let invoicePage = null;
      let filePageId = p.pageId;
      if (ev.invoiceApproved && ev.invoice && destination('invoices')) {
        const fields = ev.invoice;
        const label = [fields.supplier, fields.invoiceNumber && `#${fields.invoiceNumber}`].filter(Boolean).join(' ') || file.name;
        const invoiceTarget = destination('invoices');
        const properties = mapped() ? mappedProperties('invoices', {
          title: label, invoiceNumber: fields.invoiceNumber, supplier: fields.supplier,
          invoiceDate: fields.invoiceDate, subtotal: fields.subtotal, tax: fields.tax,
          total: fields.total, due: fields.due, customer: p.pageId, notes: ev.title || file.name,
        }) : {
          Invoice: { title: txt(label) },
          ...(fields.invoiceNumber ? { 'Invoice Number': { rich_text: txt(fields.invoiceNumber) } } : {}),
          ...(fields.supplier ? { Supplier: { rich_text: txt(fields.supplier) } } : {}),
          ...(fields.invoiceDate ? { 'Invoice Date': { date: { start: fields.invoiceDate } } } : {}),
          ...(fields.subtotal != null ? { Subtotal: { number: Number(fields.subtotal) } } : {}),
          ...(fields.tax != null ? { Tax: { number: Number(fields.tax) } } : {}),
          ...(fields.total != null ? { Total: { number: Number(fields.total) } } : {}),
          ...(fields.due ? { Due: { date: { start: fields.due } } } : {}),
          ...(p.db === 'contacts' ? { Customer: { relation: [{ id: p.pageId }] } } : {}),
          Notes: { rich_text: txt(ev.title || file.name) },
        };
        invoicePage = await n().pages.create({
          parent: { type: 'data_source_id', data_source_id: invoiceTarget.dataSourceId || invoiceTarget.ds },
          properties,
        });
        filePageId = invoicePage.id;
      }
      const block = [];
      try {
        if (file.buffer.length > 20 * 1024 * 1024) throw new Error('over the 20 MB single-upload limit');
        const up = await n().fileUploads.create({ mode: 'single_part', filename: file.name, content_type: file.mimetype });
        await n().fileUploads.send({ file_upload_id: up.id, file: { filename: file.name, data: new Blob([file.buffer], { type: file.mimetype }) } });
        const kind = file.mimetype.startsWith('image/') ? 'image' : file.mimetype === 'application/pdf' ? 'pdf' : 'file';
        block.push({ type: kind, [kind]: { type: 'file_upload', file_upload: { id: up.id }, caption: txt(`${file.name} · ${stamp()}`) } });
      } catch (e) {
        // Free Notion workspaces cap uploads at 5 MB — the file is still safe on disk.
        block.push(callout('📎', `${file.name} saved on this PC: ${file.localPath} (not uploaded: ${e.message})`, 'orange_background'));
      }
      const undo = await append(filePageId, block);
      if (invoicePage) {
        undo.push({ page: invoicePage.id });
        const summary = [ev.invoice.supplier, ev.invoice.invoiceNumber && `#${ev.invoice.invoiceNumber}`, ev.invoice.total != null && `Total ${ev.invoice.total}`].filter(Boolean).join(' · ');
        undo.push(...await append(p.pageId, [callout('🧾', `Invoice filed${summary ? `: ${summary}` : ''} · ${stamp()}`, 'orange_background')]));
      }
      p.docs = (p.docs || 0) + 1;
      saveCfg();
      if (mapped()) await touchPerson(p, { documentCount: p.docs });
      else await touch(p.pageId, { Documents: { number: p.docs } });
      return { url: invoicePage?.url || p.url, undo };
    },

    async order(chatId, info, ev) {
      const p = await person(chatId, info);
      if (mapped()) {
        const target = destination('orders');
        const fields = {
          title: ev.title, items: ev.itemsText || ev.text,
          ...(p.db === 'contacts' ? { customer: p.pageId } : {}),
          ...(ev.amount ? { amount: ev.amount } : {}), ...(ev.due ? { due: ev.due } : {}),
          status: 'New', orderDate: today(), from: info.name || chatId,
          ...(ev.orderId ? { whatsappOrderId: ev.orderId } : {}),
        };
        if (!target) {
          const undo = await append(p.pageId, [callout('🧾', `Order: ${ev.title} · ${fields.items}${ev.amount ? ` · ${ev.amount}` : ''} · ${stamp()}`, 'orange_background')]);
          await touchPerson(p);
          return { url: p.url, undo };
        }
        const page = await n().pages.create({ parent: { type: 'data_source_id', data_source_id: target.dataSourceId }, properties: mappedProperties('orders', fields) });
        const undo = await append(p.pageId, [callout('🧾', `Order logged: ${ev.title} · ${stamp()}`, 'orange_background')]);
        await touchPerson(p);
        return { url: page.url, undo: [{ page: page.id }, ...undo], orderPage: page.id };
      }
      const page = await n().pages.create({
        parent: { type: 'data_source_id', data_source_id: dbs().orders.ds },
        properties: {
          Order: { title: txt(ev.title) },
          ...(p.db === 'contacts' ? { Customer: { relation: [{ id: p.pageId }] } } : {}),
          Items: { rich_text: txt(ev.itemsText || ev.text) },
          ...(ev.amount ? { Amount: { number: ev.amount } } : {}),
          ...(ev.due ? { Due: { date: { start: ev.due } } } : {}),
          Status: { select: { name: 'New' } },
          'Order Date': { date: { start: today() } },
          From: { rich_text: txt(info.name || chatId) },
          ...(ev.orderId ? { 'WhatsApp Order ID': { rich_text: txt(ev.orderId) } } : {}),
        },
      });
      const undo = await append(p.pageId, [callout('🧾', `Order logged: ${ev.title} · ${stamp()}`, 'orange_background')]);
      await touch(p.pageId);
      return { url: page.url, undo: [{ page: page.id }, ...undo], orderPage: page.id };
    },

    // A follow-up to an earlier order: more of it, a new quantity, or a cancellation.
    async orderChange(chatId, info, ev) {
      const target = ev.target;
      const page = await n().pages.retrieve({ page_id: target.orderPage });
      const mappedItems = mapped() ? property('orders', 'items') : null;
      const old = (mappedItems ? page.properties?.[mappedItems.id] : page.properties?.Items)?.rich_text?.map((r) => r.plain_text).join('') || '';
      const items = ev.itemsText || ev.text;
      const props = mapped()
        ? mappedProperties('orders', ev.change === 'cancel' ? { status: 'Cancelled' }
          : { items: ev.change === 'add' ? `${old}; ${items}` : items, ...(ev.due ? { due: ev.due } : {}) })
        : ev.change === 'cancel' ? { Status: { select: { name: 'Cancelled' } } }
          : { Items: { rich_text: txt(ev.change === 'add' ? `${old}; ${items}` : items) }, ...(ev.due ? { Due: { date: { start: ev.due } } } : {}) };
      await n().pages.update({ page_id: target.orderPage, properties: props });
      const label = { add: 'Added', replace: 'Changed', cancel: 'Cancelled' }[ev.change];
      const undo = await append(target.orderPage, [callout('✏️', `${label}: "${ev.text}" · ${stamp()}`, 'gray_background')]);
      const p = await person(chatId, info);
      undo.push(...(await append(p.pageId, [callout('🧾', `Order ${label.toLowerCase()}: ${ev.title} · ${stamp()}`, 'orange_background')])));
      await touchPerson(p);
      return { url: page.url, undo, orderPage: target.orderPage };
    },

    // A note on another page (e.g. a document that belongs to an order).
    async note(pageId, text) {
      return append(pageId, [callout('📎', `${text} · ${stamp()}`, 'gray_background')]);
    },

    // A follow-up to an earlier meeting request: new time, or cancelled.
    async meetingChange(chatId, info, ev) {
      const p = await person(chatId, info);
      const cancel = ev.change === 'cancel';
      const when = ev.when ? ` — ${ev.when.replace('T', ' ').slice(0, 16)}` : '';
      const undo = await append(p.pageId, [{ type: 'to_do', to_do: { rich_text: txt(`📅 ${cancel ? 'Meeting cancelled' : `Meeting moved${when}`}: "${ev.title}" · ${stamp()}`), checked: cancel } }]);
      if (mapped()) await touchPerson(p, cancel ? { meetingDate: null } : ev.when ? { meetingDate: ev.when } : {});
      else await touch(p.pageId, cancel ? { 'Meeting Date': { date: null } } : ev.when ? { 'Meeting Date': { date: { start: ev.when } } } : {});
      return { url: p.url, undo };
    },

    async product(chatId, info, ev) {
      const pr = ev.product || {};
      if (mapped()) {
        const target = destination('products');
        if (!target) {
          const p = await person(chatId, info);
          const undo = await append(p.pageId, [callout('📦', `Product shared: ${pr.title || ev.title} · ${stamp()}`, 'orange_background')]);
          await touchPerson(p);
          return { url: p.url, undo };
        }
        const page = await n().pages.create({ parent: { type: 'data_source_id', data_source_id: target.dataSourceId }, properties: mappedProperties('products', {
          title: pr.title || ev.title,
          ...(pr.description ? { description: pr.description } : {}),
          ...(pr.price != null ? { price: pr.price } : {}), ...(pr.productId ? { productId: pr.productId } : {}),
          ...(info.name ? { sharedBy: info.name } : {}),
        }) });
        return { url: page.url, undo: [{ page: page.id }] };
      }
      const page = await n().pages.create({
        parent: { type: 'data_source_id', data_source_id: dbs().products.ds },
        properties: {
          Name: { title: txt(ev.title) },
          Description: { rich_text: txt(pr.description || ev.text || '') },
          ...(pr.productId ? { 'Product ID': { rich_text: txt(pr.productId) } } : {}),
          'Shared By': { rich_text: txt(info.name || chatId) },
        },
      });
      return { url: page.url, undo: [{ page: page.id }] };
    },

    // Takes back what a filing created (blocks on the person's page, order/product rows).
    async undo(entries = []) {
      for (const u of entries) {
        try {
          if (u.block) await n().blocks.delete({ block_id: u.block });
          if (u.page) await n().pages.update({ page_id: u.page, in_trash: true });
        } catch (e) { if (e.code !== 'object_not_found') throw e; } // already gone: fine
      }
    },
  };
}

module.exports = { connect, listDatabases, addDataSourceProperty, FIELD_TYPES, validateMappings, ensure, createFreshSetup, pickParent, createLogger };
