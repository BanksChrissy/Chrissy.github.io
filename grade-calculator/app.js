/* Gradebook: browser-local, dependency-free weighted grade planner. */
(() => {
  'use strict';
  const STORAGE_KEY = 'gradebook.v1';
  const THEME_KEY = 'gradebook.theme';
  const COLORS = ['#b9abff', '#71d9c1', '#f2bb77', '#83b9f7', '#ee98bc', '#bed77c', '#acb9cc'];
  const $ = (selector) => document.querySelector(selector);
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const uid = () => globalThis.crypto?.randomUUID?.() || 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const blank = (value) => value === '' || value === null || value === undefined;
  const number = (value, digits = 2) => Number(value).toLocaleString(undefined, {maximumFractionDigits: digits});
  const pct = (value) => value === null ? '—' : number(value, 2) + '%';
  const trashIcon = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5m4-5v5"/></svg>';
  let filter = 'all';
  let undoState = null;
  let toastTimer;
  let storageAvailable = true;

  function presetState(preset = 'trauma') {
    const config = preset === 'points' ? [['Assignments',100]] : preset === 'standard' ? [['Tests',60],['Homework',25],['Quizzes',15]] : [['PPS',10],['Assignments',25],['Tests',40],['Quizzes',25]];
    return {version:1, courseName:preset === 'trauma' ? 'Trauma' : 'My course', target:'80', scenario:'85', categories:config.map(([name,weight]) => ({id:uid(),name,weight:String(weight)})), assignments:[]};
  }

  function cleanImported(data) {
    if (!data || typeof data !== 'object' || data.version !== 1 || !Array.isArray(data.categories) || !Array.isArray(data.assignments)) throw new Error('Choose a Gradebook JSON export.');
    if (!data.categories.length || data.categories.length > 50 || data.assignments.length > 2000) throw new Error('The file must have 1–50 categories and at most 2,000 assignments.');
    const cleanText = (value,max = 100) => String(value ?? '').slice(0,max);
    const cleanNumeric = (value) => {
      if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return '';
      if (!['number','string'].includes(typeof value) || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(value).trim()) || !Number.isFinite(Number(value))) throw new Error('The file contains an invalid numeric value.');
      return String(Number(value));
    };
    const ids = new Set();
    const categories = data.categories.map(c => {
      if (!c || typeof c !== 'object' || !c.id || ids.has(String(c.id))) throw new Error('The file contains missing or duplicate category IDs.');
      const id = cleanText(c.id,120); if (ids.has(id)) throw new Error('The file contains duplicate category IDs.'); ids.add(id);
      return {id,name:cleanText(c.name),weight:cleanNumeric(c.weight)};
    });
    const assignmentIds = new Set();
    const assignments = data.assignments.map(a => {
      if (!a || typeof a !== 'object' || !ids.has(String(a.categoryId))) throw new Error('An assignment refers to an unknown category.');
      const id = cleanText(a.id || uid(),120); if (assignmentIds.has(id)) throw new Error('The file contains duplicate assignment IDs.'); assignmentIds.add(id);
      return {id,name:cleanText(a.name,200),categoryId:String(a.categoryId),earned:cleanNumeric(a.earned),possible:cleanNumeric(a.possible)};
    });
    return {version:1,courseName:cleanText(data.courseName),target:cleanNumeric(data.target ?? 80),scenario:cleanNumeric(data.scenario ?? 85),categories,assignments};
  }

  let state = presetState();
  let restoredError = false;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {try {state = cleanImported(JSON.parse(saved));} catch {restoredError = true;}}
    document.documentElement.dataset.theme = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {storageAvailable = false;}

  function save() {
    invalidateUndo();
    try {localStorage.setItem(STORAGE_KEY,JSON.stringify(state));storageAvailable = true;} catch {storageAvailable = false;}
    $('#save-status').textContent = storageAvailable ? 'Saved on this device' : 'Not saved · export a backup';
    $('#save-status').classList.toggle('is-warning',!storageAvailable);
  }

  function invalidateUndo() {
    if (undoState) {undoState = null;clearTimeout(toastTimer);$('#undo-action').hidden = true;$('#toast').hidden = true;}
  }

  function notify(message,previous = null) {
    clearTimeout(toastTimer);
    undoState = previous;
    $('#toast-message').textContent = message;
    $('#undo-action').hidden = !previous;
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => {$('#toast').hidden = true;undoState = null;},12000);
  }

  function confirmChange(title,message,button = 'Continue') {
    $('#confirm-title').textContent = title;
    $('#confirm-message').textContent = message;
    $('#confirm-action').textContent = button;
    return new Promise(resolve => {
      const dialog = $('#confirm-dialog');
      dialog.returnValue = 'cancel';
      dialog.addEventListener('close',() => resolve(dialog.returnValue === 'confirm'),{once:true});
      dialog.showModal();
    });
  }

  function categoryOptions(selected) {
    return state.categories.map(c => `<option value="${escape(c.id)}" ${c.id === selected ? 'selected' : ''}>${escape(c.name || 'Unnamed category')}</option>`).join('');
  }

  function renderCategories() {
    $('#category-list').innerHTML = state.categories.map((c,index) => `<div class="category-row" data-category-id="${escape(c.id)}"><span class="category-dot" style="--category-color:${COLORS[index % COLORS.length]}"></span><input class="category-name" type="text" value="${escape(c.name)}" maxlength="100" aria-label="Category ${index + 1} name" placeholder="Category name"><div class="weight-input-wrap"><input class="category-weight" type="number" min="0" max="100" step="0.1" inputmode="decimal" value="${escape(c.weight)}" aria-label="${escape(c.name || 'Category')} weight"><span>%</span></div><button class="icon-button delete-category" aria-label="Delete ${escape(c.name || 'category')}" ${state.categories.length === 1 ? 'disabled' : ''}>${trashIcon}</button></div>`).join('');
  }

  function assignmentScore(a) {
    const earned = Number(a.earned),possible = Number(a.possible);
    if (blank(a.earned)) return blank(a.possible) ? '<span class="pending-pill">Add points</span>' : '<span class="pending-pill">Upcoming</span>';
    if (possible <= 0 || !Number.isFinite(possible) || earned < 0 || !Number.isFinite(earned)) return '<span class="row-percent is-error">Check points</span>';
    return `<span class="row-percent">${number(earned / possible * 100)}<small>%</small></span>`;
  }

  function matchesFilter(a) {return filter === 'all' || (filter === 'graded' ? !blank(a.earned) : blank(a.earned));}

  function renderAssignments() {
    const visible = state.assignments.filter(matchesFilter);
    $('#assignment-list').innerHTML = visible.map(a => `<tr data-assignment-id="${escape(a.id)}"><td data-label="Assignment"><input class="assignment-name" type="text" maxlength="200" value="${escape(a.name)}" aria-label="Assignment name" placeholder="Assignment name"></td><td data-label="Category"><select class="assignment-category" aria-label="Category for ${escape(a.name || 'assignment')}">${categoryOptions(a.categoryId)}</select></td><td data-label="Earned"><input class="assignment-earned" type="number" min="0" step="any" inputmode="decimal" value="${escape(a.earned)}" aria-label="Earned points for ${escape(a.name || 'assignment')}" placeholder="—"></td><td data-label="Possible"><input class="assignment-possible" type="number" min="0.01" step="any" inputmode="decimal" value="${escape(a.possible)}" aria-label="Possible points for ${escape(a.name || 'assignment')}" placeholder="100"></td><td data-label="Grade" class="row-score">${assignmentScore(a)}</td><td data-label="Actions"><button class="icon-button delete-assignment" aria-label="Delete ${escape(a.name || 'assignment')}">${trashIcon}</button></td></tr>`).join('');
    const empty = visible.length === 0;
    $('#empty-state').hidden = !empty;
    $('.table-scroll').hidden = empty;
    const initial = state.assignments.length === 0;
    $('#empty-title').textContent = initial ? 'Your next grade starts here.' : `No ${filter === 'all' ? '' : filter + ' '}assignments yet.`;
    $('#empty-description').innerHTML = initial ? 'Add an assignment and enter its points.<br>Leave the earned score blank if it’s still ahead.' : 'Add an assignment, or choose All to see everything.';
    $('#empty-add').textContent = initial ? 'Add your first assignment' : 'Add assignment';
    $('#try-example').hidden = !initial;
    $('#clear-assignments').disabled = initial;
  }

  function setMetric(id,value) {$(id).innerHTML = value === null ? '—<span>%</span>' : `${number(value,2)}<span>%</span>`;}

  function updateResults() {
    const r = GradeMath.calculate(state);
    setMetric('#current-grade',r.current);
    setMetric('#projected-grade',r.projected);
    setMetric('#needed-grade',r.required === null ? null : Math.ceil((r.required - 1e-10) * 100) / 100);
    $('#current-tag').textContent = r.current === null ? 'GRADED WORK' : r.current >= r.target ? 'AT TARGET' : 'BELOW TARGET';
    $('#current-tag').className = 'tag' + (r.current === null ? '' : r.current >= r.target ? ' is-good' : ' is-warning');
    $('#current-note').textContent = r.errors.length ? 'Check the highlighted inputs below.' : r.current === null ? 'Add your first score to get started.' : `${r.gradedCount} graded ${r.gradedCount === 1 ? 'assignment' : 'assignments'} · ${number(r.currentWeight)}% of category weights active`;
    $('#projected-note').textContent = r.projected !== null ? r.pendingCount ? `If you score ${number(r.scenario)}% on ${r.pendingCount} upcoming ${r.pendingCount === 1 ? 'assignment' : 'assignments'}.` : 'All entered assignments have scores.' : r.errors.length ? 'Check your weights and assignment points.' : `Add points in ${r.missingCategories.map(c => c.name || 'an unnamed category').join(', ')} to project a final grade.`;
    $('#projected-tag').textContent = r.projected === null ? 'WHAT IF' : r.projected >= r.target ? 'AT TARGET' : 'BELOW TARGET';
    $('#projected-tag').className = 'tag' + (r.projected === null ? '' : r.projected >= r.target ? ' is-good' : ' is-warning');
    const status = r.neededStatus;
    const statusContent = {
      invalid:['CHECK INPUTS','Fix the inputs below to calculate what you need.'],
      incomplete:['ADD REMAINING WORK','Enter points in every weighted category to calculate what you need.'],
      complete:[r.current !== null && r.current >= r.target ? 'TARGET MET' : 'BELOW TARGET','All entered work is graded. Add upcoming assignments to plan ahead.'],
      secured:['TARGET SECURED',`You meet ${number(r.target)}% even with zero on the remaining work entered.`],
      impossible:['OVER 100% NEEDED',`A ${number(r.target)}% final grade is out of reach with the entered work, without extra credit.`],
      feasible:['YOUR PATH TO PASS',`Score at least this percentage on each upcoming assignment to finish at ${number(r.target)}%.`]
    };
    const [tag,note] = statusContent[status] || statusContent.invalid;
    $('#needed-tag').textContent = tag;
    $('#needed-note').textContent = note;
    $('.needed-card').classList.toggle('is-error',status === 'impossible');
    $('#needed-footnote').textContent = r.pendingCount ? 'Assumes all remaining assignments are entered.' : 'Based on the assignments you enter.';
    for (const [prefix,value] of [['current',r.current],['projected',r.projected]]) {
      $(`#${prefix}-progress`).style.width = `${Math.max(0,Math.min(100,value || 0))}%`;
      $(`#${prefix}-target-marker`).style.left = `${Math.max(0,Math.min(100,Number(state.target) || 0))}%`;
    }
    $('#final-range').textContent = r.minPossible === null ? '—' : `${pct(r.minPossible)} – ${pct(r.maxPossible)}`;
    $('#weight-total').textContent = `${number(r.weightTotal)} / 100%`;
    $('#weight-badge').textContent = `${number(r.weightTotal)}%`;
    $('#weight-badge').className = 'weight-badge ' + (r.validWeights ? 'is-valid' : 'is-invalid');
    $('#weight-help').textContent = r.validWeights ? 'Weights add up to 100%. You’re ready to go.' : `Weights must total 100%. ${r.weightTotal > 100 ? 'Remove ' + number(r.weightTotal - 100) : 'Add ' + number(100 - r.weightTotal)} percentage points.`;
    $('#weight-help').classList.toggle('is-warning',!r.validWeights);
    $('#weight-bar').innerHTML = state.categories.map((c,i) => `<span style="width:${Math.max(0,Number(c.weight) || 0) / Math.max(100,r.weightTotal) * 100}%;background:${COLORS[i % COLORS.length]}"></span>`).join('');
    const graded = state.assignments.filter(a => !blank(a.earned)).length;
    $('#all-count').textContent = state.assignments.length;
    $('#graded-count').textContent = graded;
    $('#upcoming-count').textContent = state.assignments.length - graded;
    document.querySelectorAll('.tab').forEach(el => {const active = el.dataset.filter === filter;el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));});
    document.querySelectorAll('[data-assignment-id]').forEach(row => {
      const a = state.assignments.find(a => a.id === row.dataset.assignmentId);
      if (a) row.querySelector('.row-score').innerHTML = assignmentScore(a);
    });
    $('#category-breakdown').innerHTML = r.categories.map((c,i) => `<div class="breakdown-row"><div class="breakdown-top"><span><i class="category-dot" style="--category-color:${COLORS[i % COLORS.length]}"></i>${escape(c.name || 'Unnamed category')}</span><strong>${pct(c.current)}</strong></div><div class="breakdown-track"><span style="width:${Math.min(100,Math.max(0,c.current || 0))}%;background:${COLORS[i % COLORS.length]}"></span></div><div class="breakdown-meta"><span>${number(c.weight)}% of course</span><span>${c.gradedCount ? number(c.earned) + ' / ' + number(c.gradedPossible) + ' pts' : 'No grades yet'}${c.pendingCount ? ' · ' + c.pendingCount + ' upcoming' : ''}</span></div></div>`).join('');
    $('#coverage-label').textContent = `${r.gradedCount} graded · ${r.pendingCount} upcoming`;
    $('#coverage-note').textContent = r.currentWeight > 0 && r.currentWeight < 100 ? `Current grade rescales the ${number(r.currentWeight)}% of category weights with graded work. Empty categories are excluded until scored.` : 'Scores are averaged by points within each category, then combined using your weights.';
    $('#validation').hidden = r.errors.length === 0;
    $('#validation').innerHTML = r.errors.length ? '<strong>A couple of numbers need a look.</strong><ul>' + r.errors.map(e => `<li>${escape(e.message)}</li>`).join('') + '</ul>' : '';
    document.querySelectorAll('[aria-invalid="true"]').forEach(el => el.removeAttribute('aria-invalid'));
    r.errors.forEach(error => {
      let el;
      if (error.field === 'target') el = $('#target');
      if (error.field === 'scenario') el = $('#scenario-number');
      if (error.id) {
        const row = [...document.querySelectorAll('[data-assignment-id]')].find(row => row.dataset.assignmentId === error.id);
        if (row && ['earned','possible'].includes(error.field)) el = row.querySelector('.assignment-' + error.field);
        const cat = [...document.querySelectorAll('[data-category-id]')].find(row => row.dataset.categoryId === error.id);
        if (cat && error.field === 'categoryWeight') el = cat.querySelector('.category-weight');
      }
      el?.setAttribute('aria-invalid','true');
    });
  }

  function render() {
    $('#course-name').value = state.courseName;
    $('#target').value = state.target;
    $('#scenario-number').value = state.scenario;
    $('#scenario-range').value = state.scenario;
    renderCategories();renderAssignments();updateResults();
  }

  function addAssignment() {
    if (state.assignments.length >= 2000) {notify('This gradebook can hold up to 2,000 assignments.');return;}
    const a = {id:uid(),name:'',categoryId:state.categories[0].id,earned:'',possible:'100'};
    state.assignments.push(a);filter = 'all';renderAssignments();updateResults();save();
    [...document.querySelectorAll('[data-assignment-id]')].find(row => row.dataset.assignmentId === a.id)?.querySelector('input')?.focus();
  }

  $('#category-list').addEventListener('input',event => {
    const row = event.target.closest('[data-category-id]');if (!row) return;
    const c = state.categories.find(c => c.id === row.dataset.categoryId);
    if (event.target.classList.contains('category-name')) {
      c.name = event.target.value;
      document.querySelectorAll('.assignment-category').forEach(select => {const selected = select.value;select.innerHTML = categoryOptions(selected);});
      row.querySelector('.category-weight').setAttribute('aria-label',(c.name || 'Category') + ' weight');
      row.querySelector('.delete-category').setAttribute('aria-label','Delete ' + (c.name || 'category'));
    } else if (event.target.classList.contains('category-weight')) c.weight = event.target.value;
    updateResults();save();
  });

  $('#category-list').addEventListener('click',async event => {
    const button = event.target.closest('.delete-category');if (!button || state.categories.length === 1) return;
    const id = button.closest('[data-category-id]').dataset.categoryId;
    const c = state.categories.find(c => c.id === id);
    const count = state.assignments.filter(a => a.categoryId === id).length;
    if (count && !await confirmChange(`Delete ${c.name || 'this category'}?`,`This also removes ${count} ${count === 1 ? 'assignment' : 'assignments'} in this category. You can undo the deletion.`, 'Delete category')) return;
    const before = clone(state);
    state.categories = state.categories.filter(c => c.id !== id);state.assignments = state.assignments.filter(a => a.categoryId !== id);
    render();save();notify('Category removed. Adjust the remaining weights to total 100%.',before);
  });

  $('#add-category').addEventListener('click',() => {
    if (state.categories.length >= 50) {notify('You can add up to 50 categories.');return;}
    state.categories.push({id:uid(),name:'New category',weight:'0'});renderCategories();renderAssignments();updateResults();save();
    const inputs = document.querySelectorAll('.category-name');inputs[inputs.length - 1].focus();inputs[inputs.length - 1].select();
  });

  $('#assignment-list').addEventListener('input',event => {
    const row = event.target.closest('[data-assignment-id]');if (!row) return;
    const a = state.assignments.find(a => a.id === row.dataset.assignmentId);
    const field = event.target.classList.contains('assignment-name') ? 'name' : event.target.classList.contains('assignment-earned') ? 'earned' : event.target.classList.contains('assignment-possible') ? 'possible' : null;
    if (!field) return;
    a[field] = event.target.value;
    if (field === 'name') {
      row.querySelector('.assignment-category').setAttribute('aria-label','Category for ' + (a.name || 'assignment'));
      row.querySelector('.assignment-earned').setAttribute('aria-label','Earned points for ' + (a.name || 'assignment'));
      row.querySelector('.assignment-possible').setAttribute('aria-label','Possible points for ' + (a.name || 'assignment'));
      row.querySelector('.delete-assignment').setAttribute('aria-label','Delete ' + (a.name || 'assignment'));
    }
    updateResults();save();
  });

  $('#assignment-list').addEventListener('change',event => {
    const row = event.target.closest('[data-assignment-id]');if (!row) return;
    const a = state.assignments.find(a => a.id === row.dataset.assignmentId);
    if (event.target.classList.contains('assignment-category')) {a.categoryId = event.target.value;updateResults();save();}
    if (filter !== 'all' && !matchesFilter(a)) renderAssignments();
  });

  $('#assignment-list').addEventListener('click',event => {
    const button = event.target.closest('.delete-assignment');if (!button) return;
    const before = clone(state);const id = button.closest('[data-assignment-id]').dataset.assignmentId;
    state.assignments = state.assignments.filter(a => a.id !== id);renderAssignments();updateResults();save();notify('Assignment removed.',before);
  });

  $('#target').addEventListener('input',event => {state.target = event.target.value;updateResults();save();});
  $('#course-name').addEventListener('input',event => {state.courseName = event.target.value;save();});
  for (const id of ['#scenario-number','#scenario-range']) $(id).addEventListener('input',event => {
    state.scenario = event.target.value;$(id === '#scenario-number' ? '#scenario-range' : '#scenario-number').value = state.scenario;updateResults();save();
  });
  $('.tabs').addEventListener('click',event => {const button = event.target.closest('[data-filter]');if (button) {filter = button.dataset.filter;renderAssignments();updateResults();}});
  $('#add-assignment').addEventListener('click',addAssignment);
  $('#empty-add').addEventListener('click',addAssignment);
  $('#clear-assignments').addEventListener('click',() => {const before = clone(state);state.assignments = [];filter = 'all';renderAssignments();updateResults();save();notify('Assignments cleared.',before);});
  $('#undo-action').addEventListener('click',() => {if (!undoState) return;state = undoState;undoState = null;filter = 'all';render();save();notify('Change undone.');});

  $('#preset').addEventListener('change',async event => {
    const preset = event.target.value;event.target.value = '';if (!preset) return;
    if (state.assignments.length && !await confirmChange('Use a different setup?','This replaces your categories and assignments. Export first if you want to keep a separate copy.','Use preset')) return;
    const before = clone(state);state = presetState(preset);filter = 'all';render();save();notify('Preset applied. Enter your course’s passing target.',before);
  });

  $('#try-example').addEventListener('click',() => {
    const before = clone(state);
    state = {version:1,courseName:'Example course',target:'80',scenario:'80',categories:[{id:'example-work',name:'Assignments',weight:'60'},{id:'example-tests',name:'Tests',weight:'40'}],assignments:[{id:uid(),name:'Completed assignments',categoryId:'example-work',earned:'90',possible:'100'},{id:uid(),name:'Midterm',categoryId:'example-tests',earned:'70',possible:'100'},{id:uid(),name:'Final exam',categoryId:'example-tests',earned:'',possible:'100'}]};
    filter = 'all';render();save();notify('Example loaded: a 60% final reaches an 80% course grade.',before);
  });

  $('#export-data').addEventListener('click',() => {
    const blob = new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
    const url = URL.createObjectURL(blob);const a = document.createElement('a');
    a.href = url;a.download = (state.courseName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || 'my-course') + '-gradebook.json';
    document.body.append(a);a.click();a.remove();setTimeout(() => URL.revokeObjectURL(url),1000);notify('Gradebook exported. Keep this file as a backup.');
  });
  $('#import-data').addEventListener('click',() => $('#import-file').click());
  $('#import-file').addEventListener('change',async event => {
    const file = event.target.files[0];event.target.value = '';if (!file) return;
    try {
      if (file.size > 2000000) throw new Error('That file is too large. Choose a Gradebook export under 2 MB.');
      const incoming = cleanImported(JSON.parse(await file.text()));
      if (state.assignments.length && !await confirmChange('Import this gradebook?',`Replace the current course with “${incoming.courseName || 'Imported course'}” and its ${incoming.assignments.length} assignments?`,'Import gradebook')) return;
      const before = clone(state);state = incoming;filter = 'all';render();save();notify('Gradebook imported.',before);
    } catch (error) {notify(error instanceof SyntaxError ? 'That file is not valid JSON. Choose a Gradebook export.' : error.message);}
  });

  function themeLabel() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    $('#theme-toggle').setAttribute('aria-label',`Switch to ${next} mode`);$('#theme-toggle').title = `Switch to ${next} mode`;
  }
  $('#theme-toggle').addEventListener('click',() => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#11131b' : '#f3f4f8';
    try {localStorage.setItem(THEME_KEY,theme);} catch {}
    themeLabel();
  });
  $('#popout').addEventListener('click',() => {
    const win = window.open(window.location.href,'gradebook-popout','popup=yes,width=1220,height=880');
    if (!win) notify('Allow pop-ups for this site, or open its link in a new tab.');
  });
  window.addEventListener('storage',event => {
    if (event.key === STORAGE_KEY && event.newValue) {try {state = cleanImported(JSON.parse(event.newValue));invalidateUndo();render();} catch {}}
  });

  render();themeLabel();
  $('#save-status').textContent = storageAvailable ? 'Saves on this device' : 'Not saved · export a backup';
  if (restoredError) notify('The saved gradebook could not be read. A fresh calculator is open; import a backup to restore it.');
})();
