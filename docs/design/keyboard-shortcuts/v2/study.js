// Disposable design model; never touches local storage or the host app.
const rows=[
 ['Window','Toggle Sidebar','⌃⌘S','Shows or hides the sidebar in the active learning window.','app'],
 ['Window','New Learning','⌘N','Opens a new learning window.','app'],
 ['Window','Open Settings','⌘,','Opens LearningHarness settings.','app'],
 ['Current session','Reload Saved Learning','⌘R','Reloads the saved session in the active window.','app'],
 ['Current session','Stop Reply','⌘.','Stops the reply in the active session.','app'],
 ['Messages & answers','Send','Return','Starts from a goal, sends a message, or submits practice thinking.','composer'],
 ['Messages & answers','Submit Answer','Return','Submits the answer to the open check.','answer'],
 ['Messages & answers','Open Waiting Check','Return','Opens the check while you are writing in Thinking while reading.','check'],
 ['Messages & answers','Insert Line Break','⇧Return','Inserts a line break in a multiline learner field.','multiline'],
 ['Diagram','Close Expanded Diagram','','Adds an alternate for the expanded diagram. Esc always closes it.','diagram']
];
const alts=[[6,'⌘Return','Answer field'],[6,'⌃Return','Answer field'],[6,'⇧⌘Return','Answer field'],[6,'⌃⇧Return','Answer field'],[6,'⇧Return','Single-line Other answer'],[7,'⌘Return','Thinking while reading'],[7,'⌃Return','Thinking while reading'],[7,'⇧⌘Return','Thinking while reading'],[7,'⌃⇧Return','Thinking while reading']];
const custom=new Map();let group=0,editing=null,slot=null,candidate='',problem='',held='';
const by=id=>document.getElementById(id), el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n};
const btn=(txt,fn,cls)=>{const b=el('button',cls,txt);b.onclick=fn;return b};const slots=rows.map((r,i)=>({id:i,owner:i,base:r[2],scope:r[4]})).concat(alts.map(([i,k,label],j)=>({id:10+j,owner:i,base:k,scope:label.startsWith('Single')?'other':rows[i][4],label})));
const value=s=>custom.has(s)?custom.get(s):slots[s].base;
function overlaps(a,b){return a===b||a==='app'||b==='app'||(a==='multiline'&&['composer','answer','check'].includes(b))||(b==='multiline'&&['composer','answer','check'].includes(a))||([a,b].includes('answer')&&[a,b].includes('other'))}
function conflict(k){if(['⌘↓','⌘↑','⌘C','⌘V','⌘X','⌘A','⌘Z','⇧⌘Z','⌘Q','⌘W','⌘H','⌘Tab','⌘ '].includes(k))return 'Reserved for standard Mac navigation or editing.';const taken=slots.find(a=>a.id!==slot&&overlaps(a.scope,slots[slot].scope)&&value(a.id)===k);return taken?'Already used by '+rows[taken.owner][1]+'. Choose different keys.':''}
function start(i,s=i){editing=i;slot=s;candidate='';problem='';held='';draw(true)}
function finish(){const i=editing;editing=slot=null;candidate=problem=held='';draw();by('row'+i)?.focus({preventScroll:true})}
function set(k){if(k&&(problem=conflict(k))){candidate=k;draw(true);return}if(k===slots[slot].base)custom.delete(slot);else custom.set(slot,k);finish()}
function keys(n,k){n.replaceChildren();const chars=k.match(/[⌘⇧⌥⌃]|Return|./gu)||[];if(!chars.length)n.append(el('span','','Press new keys'));else chars.forEach(c=>n.append(el('kbd','',c)))}
function redrawKeys(){keys(by('capture'),held||candidate);by('feedback').className='feedback'+(problem?' error':'');by('feedback').textContent=problem||(candidate?'Ready to use.':'Press a combination. Esc cancels.');by('apply').disabled=!candidate||!!problem||candidate===value(slot)}
function draw(focus=false){const list=by('list');list.replaceChildren();let prev='',box;
 rows.forEach(([section,title,d,desc,scope],i)=>{if(section!==prev){prev=section;const block=el('section','block');block.append(el('h3','',section));box=el('div','rows');block.append(box);list.append(block)}
 const unit=el('div','unit'+(editing===i?' active':''));box.append(unit);const r=btn('',()=>editing===i?finish():start(i),'row');r.id='row'+i;r.setAttribute('aria-expanded',String(editing===i));const name=el('span','',title);if(i>=5)name.append(el('small','scope',['Goal, message or practice','Open check','Collapsed check','Multiline fields','Expanded diagram'][i-5]));r.append(name,el('span','chord',value(i)||'Add shortcut…'));unit.append(r);if(editing!==i)return;
 const ed=el('div','edit');unit.append(ed);ed.append(el('p','desc',desc));const subs=slots.filter(a=>a.owner===i&&a.id!==i);if(subs.length){const select=el('select');select.setAttribute('aria-label','Binding to edit');[slots[i],...subs].forEach(a=>{const opt=el('option','',(a.label||'Primary')+' · '+(value(a.id)||'Not set'));opt.value=a.id;select.append(opt)});select.value=slot;select.style.marginBottom='8px';select.onchange=()=>start(i,+select.value);ed.append(select)}
 const area=el('div','capture');area.id='capture';area.tabIndex=0;area.setAttribute('aria-label','Record a new shortcut');const f=el('p','feedback');f.id='feedback';f.setAttribute('aria-live','polite');ed.append(area,f);
 const actions=el('div','actions');const clear=btn('Clear',()=>set(''));clear.disabled=!value(slot);actions.append(clear);if(custom.has(slot))actions.append(btn('Restore Default',()=>set(slots[slot].base)));actions.append(el('div','space'),btn('Cancel',finish));const apply=btn('Use Shortcut',()=>set(candidate),'apply');apply.id='apply';actions.append(apply);ed.append(actions);redrawKeys();if(focus)area.focus({preventScroll:true});
 })}
function pick(k){candidate=k;held='';problem=conflict(k);redrawKeys()}
document.addEventListener('keydown',e=>{if(editing===null||e.isComposing)return;if(e.key==='Escape'){e.preventDefault();finish();return}if(e.target!==by('capture')||e.key==='Tab')return;e.preventDefault();if(e.repeat)return;
 const mods=(e.ctrlKey?'⌃':'')+(e.altKey?'⌥':'')+(e.shiftKey?'⇧':'')+(e.metaKey?'⌘':'');if(['Alt','Meta','Control','Shift'].includes(e.key)){held=mods;redrawKeys();return}
 let k=e.key==='Enter'?'Return':e.key==='ArrowDown'?'↓':e.key==='ArrowUp'?'↑':e.key.toUpperCase();
 if((k!=='Return'&&!e.metaKey)||(k==='Return'&&slots[slot].scope==='app'&&!e.metaKey)||(!['Return','↓','↑'].includes(k)&&!/^[A-Z0-9.,]$/.test(k))){held=candidate='';problem='Use a Command combination'+(editing>=5?', or Return in a learning field.':'.');redrawKeys();return}pick(mods+k)});
document.addEventListener('keyup',()=>{if(held&&editing!==null){held='';redrawKeys()}});window.addEventListener('blur',()=>{if(editing!==null)finish()});
function switchTo(n){group=n;editing=slot=null;draw()}
function scene(s){switchTo(s==='lesson'?1:0);if(s==='idle')return;if(s==='lesson'){start(6);by('row6').scrollIntoView({block:'start'});return}start(0);if(s==='conflict')pick('⌘R');if(s==='candidate')pick('⌥⌘S');if(s==='saved')set('⌥⌘S')}
document.querySelectorAll('[data-scene]').forEach(b=>b.onclick=()=>scene(b.dataset.scene));const qs=new URLSearchParams(location.search);document.documentElement.classList.toggle('dark',qs.has('dark')||(!qs.has('light')&&matchMedia('(prefers-color-scheme: dark)').matches));if(qs.has('capture')){document.documentElement.classList.add('captureOnly');if(qs.has('narrow'))document.querySelector('.sample').style.width='420px'}by('appearance').onclick=()=>document.documentElement.classList.toggle('dark');scene(qs.get('state')||'idle');
