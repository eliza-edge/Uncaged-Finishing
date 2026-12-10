/*
 * Base colors: the uncoated material our coating colors are built on.
 *
 * Each base is one color in one material, e.g. "Onyx Signature" and
 * "Onyx Luxe" are two bases. A base has its textures (a base is made with a
 * texture), a Pantone code and the production facilities that can make it.
 * Finishes belong to the coating color, not the base.
 *
 * Saved as "base-<id>", one record per base; "baseSettings" remembers that
 * the starting bases were created. Stock Offerings and Partner Projects read
 * them through window.baseData.
 *
 * Colors saved before bases existed only have base names (e.g. "Onyx") and a
 * material. resolve() matches those to a base by name and material, so nothing
 * has to be re-entered; a color saved from now on stores the base ids.
 */
(function(){
  const PREFIX = 'base-';
  const SETTINGS_KEY = 'baseSettings';
  const MATERIALS = ['Signature','Luxe'];
  const TEXTURES = ['Lenzo','Pebble','Nappa'];
  const FACILITIES = ['Trelleborg','Chemprene','CS Rubber'];
  // Starting bases. Textures are a first guess from today's offerings
  // (Luxe is Lenzo; Signature is Pebble and Nappa) and can be changed with Edit.
  const SEEDS = [
    ['Onyx','Signature'], ['Onyx','Luxe'], ['Coffee','Signature'], ['Stone','Signature'],
    ['Cool Grey','Signature'], ['Natural','Luxe'], ['Cherry','Signature'], ['Off-White','Luxe'],
  ];
  const SEED_TEX = {Signature:['Pebble','Nappa'], Luxe:['Lenzo']};

  let bases = [];
  let loaded = false;
  const listeners = [];
  let editing = null;

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const norm = s => String(s||'').trim().toLowerCase();
  const slug = s => String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const LG = (name, base) => window.lists ? window.lists.get(name, base) : base;
  const LA = (name, label) => window.lists ? window.lists.attrs(name, label) : '';

  function live(){ return bases.filter(b=>!b.deletedAt).sort((a,b)=>(a.order||0)-(b.order||0)); }
  function byId(id){ return bases.find(b=>b.id===id) || null; }
  function label(b){ return b ? [b.name, b.material].filter(Boolean).join(' ') : ''; }
  function normalize(b){
    b.textures = Array.isArray(b.textures) ? b.textures : [];
    b.facilities = Array.isArray(b.facilities) ? b.facilities : [];
    b.pantone = b.pantone || '';
    if(typeof b.order !== 'number') b.order = Date.now();
    return b;
  }
  function blank(){ return {id:'', name:'', material:'Signature', pantone:'', textures:[], facilities:[], order: Math.max(0, ...bases.map(b=>b.order||0)) + 1}; }
  async function save(b){ b.updatedAt = new Date().toISOString(); await window.storage.set(PREFIX + b.id, JSON.stringify(b)); }

  // The bases a color is on. Uses its saved base ids, or for a color saved
  // before bases existed, matches its base names (and material) to a base.
  // A name that matches more than one base and can't be told apart by the
  // material comes back as {name} with no base, so it shows as "pick one".
  function resolve(item){
    if(!item) return [];
    if(Array.isArray(item.baseIds)) return item.baseIds.map(byId).filter(b=>b && !b.deletedAt);
    const mats = String(item.material||'').split(/[\/,+&]| and /i).map(norm).filter(Boolean);
    return (item.bases || []).map(name=>{
      const hits = live().filter(b=>norm(b.name)===norm(name));
      const byMat = hits.filter(b=>mats.includes(norm(b.material)));
      if(byMat.length === 1) return byMat[0];
      if(hits.length === 1) return hits[0];
      return {name, unresolved:true};
    });
  }

  async function load(){
    try {
      let settings = {};
      try { settings = JSON.parse((await window.storage.get(SETTINGS_KEY)).value) || {}; } catch(e){}
      const {keys} = await window.storage.list(PREFIX);
      const recs = await Promise.all(keys.map(k=>window.storage.get(k).then(r=>JSON.parse(r.value)).catch(()=>null)));
      bases = recs.filter(Boolean).map(normalize);
      if(!settings.seeded){
        // Fixed ids, so two people opening the app at once can't create duplicates.
        for(const [i, [name, material]] of SEEDS.entries()){
          const id = slug(name) + '-' + slug(material);
          if(bases.some(b=>b.id===id)) continue;
          const b = normalize({id, name, material, pantone:'', textures:SEED_TEX[material].slice(), facilities:[], order:i});
          await save(b); bases.push(b);
        }
        await window.storage.set(SETTINGS_KEY, JSON.stringify({seeded:true}));
      }
    } catch(e){ console.error('Couldn’t load base colors', e); }
    loaded = true;
    changed();
  }
  function changed(){ listeners.forEach(f=>{ try { f(); } catch(e){ console.error(e); } }); }

  // ---------- add / edit form ----------
  function ensureModal(){
    if(document.getElementById('bsModal')) return;
    const el = document.createElement('div');
    el.className = 'modal-overlay'; el.id = 'bsModal';
    el.innerHTML = `<div class="modal dv-modal" style="max-width:620px"><h2 id="bsTitle"></h2><div id="bsBody"></div>
      <div class="modal-actions">
        <button class="btn danger" id="bsDelete" style="margin-right:auto">Delete base</button>
        <button class="btn secondary" id="bsCancel">Cancel</button>
        <button class="btn" id="bsSave">Save</button>
      </div></div>`;
    document.body.appendChild(el);
    el.querySelector('#bsCancel').addEventListener('click', close);
    el.querySelector('#bsSave').addEventListener('click', saveForm);
    el.querySelector('#bsDelete').addEventListener('click', deleteBase);
    el.addEventListener('click', e=>{ if(e.target === el) close(); });
    // "+ Another…" lists: picking one ticks it (lists.js handles "+ Add new…").
    el.addEventListener('change', e=>{
      const map = {bsAddTexture:'textures', bsAddFacility:'facilities'};
      const k = map[e.target.id];
      if(!k || !e.target.value || e.target.value === '__new__') return;
      read();
      if(!editing[k].includes(e.target.value)) editing[k].push(e.target.value);
      fill();
    });
  }
  function checks(cls, all, on){
    return [...new Set([...all, ...on])].map(x=>`<label><input type="checkbox" class="${cls}" value="${esc(x)}" ${on.includes(x)?'checked':''}> ${esc(x)}</label>`).join('');
  }
  function fill(){
    const b = editing, isNew = !b.id;
    document.getElementById('bsBody').innerHTML = `
      <div class="form-grid">
        <div class="form-field"><label>Color name</label><input id="bsName" value="${esc(b.name)}" placeholder="e.g. Off-White"></div>
        <div class="form-field"><label>Pantone code</label><input id="bsPantone" value="${esc(b.pantone)}"></div>
        <div class="form-field full"><label>Material</label><div class="dv-checks">
          ${isNew
            ? checks('bsMat', LG('material', MATERIALS), b.materials || [b.material])
            : MATERIALS.concat(LG('material', MATERIALS).filter(m=>!MATERIALS.includes(m))).map(m=>`<label><input type="radio" name="bsMat" class="bsMat" value="${esc(m)}" ${b.material===m?'checked':''}> ${esc(m)}</label>`).join('')}
        </div>${isNew ? `<span class="dv-hint">Tick both if it comes in Signature and Luxe; each gets its own row (e.g. Onyx Signature and Onyx Luxe).</span>` : ''}</div>
        <div class="form-field full"><label>Textures</label><div class="dv-checks">
          ${checks('bsTex', LG('texture', TEXTURES), b.textures)}
          <select id="bsAddTexture" ${LA('texture','texture')}><option value="">+ Another texture…</option>${LG('texture', TEXTURES).filter(t=>!TEXTURES.includes(t)).map(t=>`<option>${esc(t)}</option>`).join('')}<option value="__new__">+ Add new…</option></select>
        </div></div>
        <div class="form-field full"><label>Production facility</label><div class="dv-checks">
          ${checks('bsFac', LG('facility', FACILITIES), b.facilities)}
          <select id="bsAddFacility" ${LA('facility','production facility')}><option value="">+ Another facility…</option>${LG('facility', FACILITIES).filter(t=>!FACILITIES.includes(t)).map(t=>`<option>${esc(t)}</option>`).join('')}<option value="__new__">+ Add new…</option></select>
        </div><span class="dv-hint">Tick every facility that can make it.</span></div>
      </div>`;
  }
  function read(){
    const v = id => (document.getElementById(id) || {}).value || '';
    const got = cls => [...document.querySelectorAll(`#bsModal .${cls}:checked`)].map(x=>x.value);
    editing.name = v('bsName').trim(); editing.pantone = v('bsPantone').trim();
    const mats = got('bsMat');
    if(editing.id) editing.material = mats[0] || editing.material; else editing.materials = mats;
    editing.textures = got('bsTex'); editing.facilities = got('bsFac');
  }
  function open(b){
    ensureModal();
    editing = b ? JSON.parse(JSON.stringify(b)) : Object.assign(blank(), {materials:['Signature']});
    document.getElementById('bsTitle').textContent = b ? 'Edit ' + label(b) : 'New base color';
    document.getElementById('bsDelete').style.display = b ? '' : 'none';
    fill();
    document.getElementById('bsModal').classList.add('open');
    document.getElementById('bsName').focus();
  }
  function close(){ document.getElementById('bsModal').classList.remove('open'); editing = null; }
  async function saveForm(){
    read();
    const e = editing;
    if(!e.name) return alert('Give the base a color name.');
    const mats = e.id ? [e.material] : (e.materials || []);
    if(!mats.length) return alert('Pick Signature, Luxe or both.');
    const clash = mats.find(m=>live().some(b=>b.id!==e.id && norm(b.name)===norm(e.name) && norm(b.material)===norm(m)));
    if(clash) return alert(`${e.name} ${clash} is already a base.`);
    const btn = document.getElementById('bsSave'); btn.disabled = true;
    try {
      if(e.id){
        const b = normalize(Object.assign({}, e)); delete b.materials;
        await save(b);
        const i = bases.findIndex(x=>x.id===b.id); if(i >= 0) bases[i] = b; else bases.push(b);
      } else {
        for(const m of mats){
          let id = slug(e.name) + '-' + slug(m);
          if(bases.some(b=>b.id===id)) id += '-' + Date.now().toString(36);
          const b = normalize({id, name:e.name, material:m, pantone:e.pantone, textures:e.textures.slice(), facilities:e.facilities.slice(), order: blank().order});
          await save(b); bases.push(b);
        }
      }
      close(); changed();
    } catch(err){ /* the storage layer shows a banner */ }
    finally { btn.disabled = false; }
  }
  async function deleteBase(){
    const b = byId(editing.id); if(!b) return close();
    if(!confirm(`Delete the base ${label(b)}? Colors on it will show under "Base not set" until you pick another base. You can't undo this from the app, but the record is kept.`)) return;
    b.deletedAt = new Date().toISOString(); await save(b); close(); changed();
  }

  window.baseData = {
    loaded: () => loaded,
    list: () => live(),
    byId: id => { const b = byId(id); return b && !b.deletedAt ? b : null; },
    label,
    resolve,
    open,                                  // open(base) to edit, open() to add
    onChange: f => listeners.push(f),
    materials: MATERIALS,
  };
  function start(){ if(window.storage) load(); else setTimeout(start, 50); }
  start();
})();
