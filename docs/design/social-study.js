const paths={
  back:'m14 6-6 6 6 6',chev:'m9 6 6 6-6 6',home:'m3 10 9-7 9 7 M5 9v12h5v-7h4v7h5V9',plus:'M12 4v16 M4 12h16',
  person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 6 0 0 1 16 0v2',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 6v6l4 2',
  sheets:'M5 7h12v14H5z M9 3h12v14 M8 11h6 M8 15h6',
  friends:'M13 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M3 20v-2a6.5 5 0 0 1 13 0v2 M16 5a3.5 3.5 0 0 1 0 7 M18 14q4 1 4 6',
  groups:'M2 7h8l2 2h10v11H2z M5 4h7l2 2h6',
  bell:'M4 17q2-2 2-7a6 6 0 0 1 12 0q0 5 2 7z M9 20q3 3 6 0',
  settings:'M4 6h10 M18 6h2 M4 12h2 M10 12h10 M4 18h10 M18 18h2 M14 3v6 M7 9v6 M15 15v6',
  check:'m4 12 5 5L20 6', lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3'
};
const icon=k=>'<svg class="ico '+(k==='chev'?'chev':'')+'" viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sticker=k=>'<span class="sticker '+k+'" aria-hidden="true"></span>';
const photo='assets/karaoke.webp';
const people=['Jules','Sam','Noor','Alex'];
const groups=[{name:'Karaoke crew',members:['Jules','Sam']},{name:'Friday regulars',members:['Sam','Noor','Alex']}];
const packs=[
 {title:'Karaoke night',art:'tape',color:'',prompts:['Song choice','Sing-along value','Would sing again']},
 {title:'Pizza night',art:'pizza',color:'food',prompts:['Flavor','Crust','Would order again']},
 {title:'Game night',art:'dice',color:'game',prompts:['First impressions','Fun with friends','Play again']}
];
const menu=[['Your activity','activity','time'],['Friends','friends','friends'],['Groups','groups','groups'],['Templates','templates','sheets'],['Notification settings','preferences','bell'],['Settings and privacy','settings','settings']];
const button=(label,action,cls='primary',attr='')=>'<button class="'+cls+'" data-act="'+action+'" '+attr+'>'+label+'</button>';
const row=(label,detail,action,glyph='')=>'<button class="listbtn" data-act="'+action+'">'+(glyph?icon(glyph):'')+'<span><strong>'+esc(label)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span>'+icon('chev')+'</button>';
const title=t=>'<h2 tabindex="-1">'+esc(t)+'</h2>';
const avatar=(v)=>'<span class="avatar" aria-hidden="true">'+esc(v.split(' ').map(s=>s.charAt(0)).slice(0,2).join(''))+'</span>';
const make=(key,screen)=>({el:document.getElementById(key),key,stack:[screen],name:'Milo Park',username:'milopark',request:'pending',tab:0,query:'',pack:0,draftTitle:'Friday night set',draftPrompts:[],pendingGroup:0,chosen:new Set(),count:3,friendsTab:0,homeTab:0,pref:[true,true,false],baseline:false,committed:null});
const views=[make('personal','profile'),make('host','templates'),make('voter','result')];
const phoneHeader=(v,screen)=>{
 const root=v.stack.length===1;
 if(v.gallery&&screen==='home')return '<div class="top homebrand"><span class="word">how u liking<b>?</b></span><span class="space"></span>'+button(icon('bell'),'bell','bellAction','aria-label="Notifications"')+'</div>';
 const titles={profile:'Profile',edit:'Edit profile',activity:'Your activity',result:'Round results',hostresult:'Host results',templates:'Templates',preview:'Template preview',home:'Home',draft:'New round',audience:'Send to',sent:'Round sent',friends:'Friends',groups:'Groups',members:'Group members',settings:'Settings and privacy',preferences:'Notification settings',bell:'Notifications',requests:'Friend requests'};
 const entryParent=root&&['templates','result'].includes(screen)?(screen==='templates'?'profile':'activity'):null;
 const left=entryParent?button(icon('back'),'entry-'+entryParent,'back','aria-label="Back to '+(entryParent==='profile'?'Profile':'Your activity')+'"'):root?'':button(icon('back'),'back','back','aria-label="Back"');
 const right=screen==='home'?button(icon('bell'),'bell','smallbtn','aria-label="Notifications"'):'';
 const named=['profile','result','hostresult','preview','members'].includes(screen);
 if(!named&&!left&&!right)return '<div style="height:16px;flex:none"></div>';
 return '<div class="top">'+left+'<strong>'+(named?esc(titles[screen]):'')+'</strong><span class="space"></span>'+right+'</div>';
};
const tabbar=(screen)=>'<nav class="tabbar" aria-label="App navigation">'+[['home','home','Home'],['draft','plus','New round'],['profile','person','Profile']].map(([a,i,l])=>'<button data-act="tab-'+a+'" '+(screen===a?'aria-current="page"':'')+'><span class="tabicon">'+icon(i)+'</span>'+l+'</button>').join('')+'</nav>';
const switcher=(items,selected,act)=>'<div class="switch">'+items.map((s,i)=>button(esc(s),act+i,'','aria-pressed="'+(i===selected)+'"')).join('')+'</div>';
const notice=t=>'<div class="note">'+esc(t)+'</div>';
const cover=(p,i,interactive)=>'<'+(interactive?'button data-act="pick-'+i+'"':'div')+' class="cover '+p.color+'">'+sticker(p.art)+'<span class="coverTitle">'+esc(p.title)+'</span><span class="meta">'+p.prompts.length+' questions'+(interactive?' · Preview →':'')+'</span></'+(interactive?'button':'div')+'>';
const smallPack=(p,i)=>'<button class="template" data-act="pick-'+i+'"><span class="miniart '+p.color+'">'+sticker(p.art)+'</span><span><strong>'+esc(p.title)+'</strong><small>'+p.prompts.length+' questions</small></span>'+icon('chev')+'</button>';
function profile(v){
 if(v.baseline)return '<div class="current"><div class="identity">'+avatar(v.name)+'<div><strong>'+esc(v.name)+'</strong><p class="sub">@'+esc(v.username)+'</p></div><span class="space"></span>'+button('Edit','edit','smallbtn')+'</div>'+menu.map(([l,a,i])=>row(l,'',a,i)).join('')+'</div>';
 return '<div class="poster">'+avatar(v.name)+button('Edit','edit','edit','aria-label="Edit profile"')+'<span class="name">'+esc(v.name)+'</span><span>@'+esc(v.username)+'</span>'+sticker('star')+'</div>'+
  '<div class="quick">'+[['Your activity','Votes you cast','time','activity'],['Templates','Saved questions','sheets','templates']].map(([l,s,i,a])=>button(icon(i)+'<span><strong>'+l+'</strong><small>'+s+'</small></span>',a,'')).join('')+'</div>'+
  '<p class="section">Your people</p>'+row('Friends','','friends','friends')+row('Groups','','groups','groups')+
  '<p class="section">Account</p>'+row('Notification settings','','preferences','bell')+row('Settings and privacy','','settings','settings');
}
const field=(label,value,key)=>'<label class="field">'+esc(label)+'<input data-field="'+key+'" value="'+esc(value)+'" maxlength="120"></label>';
const read=(label,value)=>'<div class="scorerow"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
const items=(arr)=>arr.map(x=>'<div class="readrow">'+avatar(x)+'<strong>'+esc(x)+'</strong></div>').join('');
const eligiblePeople=v=>v.request==='accepted'?[...people,'River']:people;
const groupsFor=v=>v.savedGroups??groups;
const unique=v=>new Set([...v.chosen].flatMap(x=>x.startsWith('g')?groupsFor(v)[Number(x.slice(1))].members:[eligiblePeople(v)[Number(x.slice(1))]]));
const pickRow=(key,label,desc,checked)=>'<label class="pick"><span>'+esc(label)+(desc?'<small class="sub" style="display:block">'+esc(desc)+'</small>':'')+'</span><input type="checkbox" data-pick="'+key+'" '+(checked?'checked':'')+'></label>';
const ballot=[['Song choice',4],['Sing-along value',5],['Would sing again',4]];
function participation(voted,invited){return '<span class="participation"><strong>'+voted+' of '+invited+'</strong><span>invited '+(invited===1?'friend':'friends')+' voted</span></span>';}
function result(v,host){
 if(host&&v.committed)return title(v.committed.title)+'<img class="photo" src="'+photo+'" alt="The round photo you chose"><p class="section">Hosted by you</p><h3>No ratings yet</h3>'+participation(0,v.committed.to.length)+'<p class="section">Invited friends</p>'+items(v.committed.to);
 const count=v.count;
 return '<article class="receipt"><div class="result-photo"><img class="photo" src="'+photo+'" alt="The microphone from Friday night set">'+sticker('tape')+'</div><p class="meta">'+(host?'Hosted by you':'Hosted by Jules')+'</p><div class="occasion">Friday night set</div><p class="sub">Voting ends Friday at 10 pm</p>'+
 (host||count>=3?'<div class="ticketfoot"><div><p class="meta" style="margin:0 0 7px">Overall average</p><span class="score">'+(count===3?'4.2':'4.0')+'<small> / 5</small></span></div>'+participation(count,5)+'</div>':
 '<div class="line"></div>'+participation(count,5)+'<p class="hint">Group averages appear after 3 ballots.</p>')+'</article>'+
 (host?'<h3>Submitted ballots</h3>'+items(['Milo','Sam',...(count===3?['Noor']:[])]):'<div class="spaced"><h3>Your ratings</h3><span class="meta">'+icon('check').replace('class="ico ','style="width:13px;height:13px" class="ico ')+' Saved</span></div>'+ballot.map(([q,s])=>read(q,s+' / 5')).join('')+'<p class="hint">Jules can see the scores you gave.</p>')+
 (v.key==='voter'&&!v.gallery?'<p class="section">Compare sample participation</p>'+switcher(['2 ballots','3 ballots'],count-2,'count-'):'');
}
function libraryItems(v){
 const q=v.query.trim().toLowerCase();
 const indices=(v.tab===0?[0,1,2]:[2]).filter(i=>packs[i].title.toLowerCase().includes(q)||(v.tab===1&&q==='@jules'));
 const own=v.tab===0&&v.personalTemplate?.name.toLowerCase().includes(q)?row(v.personalTemplate.name,v.personalTemplate.questions.length+' questions','savedTemplate','sheets'):'';
 if(!indices.length&&!own)return notice('No matching templates.');
 const listing=indices.map(i=>(i===0&&v.tab===0&&!q)?cover(packs[i],i,true):smallPack(packs[i],i)).join('');
 return (v.tab===1?'<p class="section">From the directory</p>':v.tab===2?'<p class="section">Favourited listings</p>':'')+own+listing+(v.tab===1?'<p class="hint">Game night · by @jules · 4.5 / 5 from 8 template ratings</p>':'');
}
function templates(v){
 const label=v.tab===1?'Search titles or @username':'Search templates';
 return title('Templates')+switcher(['My templates','Discover','Favourites'],v.tab,'lib-')+'<input class="librarySearch" type="search" data-field="library" aria-label="'+label+'" placeholder="'+label+'" value="'+esc(v.query)+'"><div data-matches>'+libraryItems(v)+'</div>';
}
function draft(v){
 return title('New round')+'<div class="hrow" style="gap:10px"><img src="'+photo+'" class="detailphoto" alt="Selected karaoke microphone photo"><div><strong>Round photo</strong><p class="sub">From your sample draft</p></div></div>'+field('Round title',v.draftTitle,'draftTitle')+
 '<p class="section">Questions</p>'+(v.draftPrompts.length?v.draftPrompts.map((p,i)=>field('Question '+(i+1),p,'q-'+i)).join(''):'<p class="sub">Choose a set of prompts or write your own.</p>')+
 button('Use a template','templates','secondary')+button('Add a question','add','secondary',v.draftPrompts.length>=10?'disabled':'')+button('Choose friends','audience','primary',validDraft(v)?'':'disabled');
}
const validDraft=v=>!!v.draftTitle.trim()&&v.draftPrompts.length>0&&v.draftPrompts.every(p=>p.trim());
function audience(v){
 return title('Send to')+'<p class="section">Saved groups</p>'+groupsFor(v).map((g,i)=>pickRow('g'+i,g.name,g.members.length+' members',v.chosen.has('g'+i))).join('')+'<p class="section">Friends</p>'+eligiblePeople(v).map((p,i)=>pickRow('p'+i,p,'',v.chosen.has('p'+i))).join('')+'<p class="hint" aria-live="polite" data-total></p>'+button('Send round','confirm','primary',unique(v).size?'':'disabled');
}
function total(v){const u=unique(v).size;return 'Private · '+u+' unique '+(u===1?'friend':'friends');}
function screenContent(v,s){
 if(v.gallery){const extra=galleryScreen(v,s);if(extra!==undefined)return extra;}
 const p=packs[v.pack];
 switch(s){
 case 'profile':return profile(v);
 case 'edit':return title('Edit profile')+avatar(v.name)+'<p class="hint">Profile photo · Optional. Visible to your friends.</p>'+field('Display name',v.name,'editName')+field('Username',v.username,'editUsername')+button('Save changes','save-name');
 case 'activity':return title('Your activity')+'<p class="sub">Rounds you voted in</p>'+row('Friday night set','Jules · Your ratings saved','result','time');
 case 'result':return result(v,false);
 case 'hostresult':return result(v,true);
 case 'templates':return templates(v);
 case 'preview':return cover(p,v.pack,false)+'<p class="section">Questions in this set</p>'+p.prompts.map((q,i)=>read(q,String(i+1))).join('')+button('Use '+p.prompts.length+' questions','import');
 case 'draft':return draft(v);
 case 'audience':return audience(v);
 case 'sent':return '<div class="sent">'+sticker('star').replace('sticker ','sticker successArt ')+title('Round sent')+'<h3>'+esc(v.committed.title)+'</h3><p class="hint">Invited '+esc(v.committed.to.join(', '))+'.</p>'+button('Go to My rounds','my-rounds')+'</div>';
 case 'friends':return title('Friends')+switcher(['Your friends','Requests'],v.friendsTab,'fr-')+(v.friendsTab?(v.request==='pending'?'<p class="section">Received</p><div class="readrow">'+avatar('River')+'<span><strong>River</strong><br><span class="sub">Wants to be friends</span></span></div>'+button('Accept request','accept')+button('Decline request','decline','secondary'):notice(v.request==='accepted'?'Request accepted. River is now in Your friends.':'Request declined.')):items(v.request==='accepted'?[...people,'River']:people));
 case 'groups':return title('Groups')+groups.map((g,i)=>row(g.name,g.members.length+' members','group-'+i,'groups')).join('');
 case 'members':return title(groups[v.pendingGroup].name)+'<p class="sub">Members of this saved group</p>'+items(groups[v.pendingGroup].members);
 case 'settings':return title('Settings and privacy')+row('Edit profile','','edit','person')+row('Notification settings','','preferences','bell')+'<p class="section">Other account controls</p>'+['Change email','Blocked accounts','Diagnostics','Delete account'].map(t=>'<div class="readrow">'+esc(t)+'</div>').join('');
 case 'preferences':return title('Notification settings')+'<p class="section">This device</p>'+notice('Push is off on this phone. In-app notifications are available from Home.')+'<p class="section">Account preferences</p>'+['Friend activity','Round invites','Round updates'].map((t,i)=>'<label class="pick">'+t+'<input data-pref="'+i+'" type="checkbox" '+(v.pref[i]?'checked':'')+'></label>').join('');
 case 'home':return title('Home')+switcher(['To vote','My rounds'],v.homeTab,'hm-')+(v.homeTab?(v.committed?row(v.committed.title,'No ratings yet · 0 of '+v.committed.to.length+' voted','hostresult','time'):row('Friday night set','Hosted by you · 3 of 5 voted','hostresult','time')):notice('You’re all caught up. New invitations from your friends will appear here.'));
 case 'bell':return title('Notifications')+(v.request==='pending'?row('Friend request','River wants to be friends','requests','friends'):notice('You’re up to date.'));
 default:return '';
 }
}
function render(v,focus=false){
 const s=v.stack.at(-1);
 v.el.innerHTML=phoneHeader(v,s)+'<div class="scroll" tabindex="-1" aria-label="Screen content">'+screenContent(v,s)+'</div>'+(['home','profile'].includes(s)?tabbar(s):'');
 if(s==='audience')v.el.querySelector('[data-total]').textContent=total(v);
 if(focus)v.el.querySelector('.scroll').focus({preventScroll:true});
}
function go(v,s){if(v.stack.at(-1)!==s)v.stack.push(s);render(v,true);}
function handle(v,a){
 if(v.gallery&&galleryAction(v,a))return;
 if(a==='accept'||a==='decline'){v.request=a==='accept'?'accepted':'declined';return render(v,true);}
 if(a==='back'){if(v.stack.length>1)v.stack.pop();return render(v,true);}
 if(a.startsWith('entry-')){v.stack=a==='entry-profile'?['profile']:['profile','activity'];return render(v,true);}
 if(a.startsWith('tab-')){v.stack=[a.slice(4)];return render(v,true);}
 if(a.startsWith('pick-')){v.pack=Number(a.slice(5));return go(v,'preview');}
 if(a.startsWith('lib-')){v.tab=Number(a.slice(4));v.query='';}
 else if(a.startsWith('fr-'))v.friendsTab=Number(a.slice(3));
 else if(a.startsWith('hm-'))v.homeTab=Number(a.slice(3));
 else if(a.startsWith('count-'))v.count=Number(a.slice(6))+2;
 else if(a.startsWith('group-')){v.pendingGroup=Number(a.slice(6));return go(v,'members');}
 else if(a==='import'){
  if(v.draftPrompts.length&&!window.confirm('Replace the questions in this draft?'))return;
  v.draftPrompts=packs[v.pack].prompts.slice();const idx=v.stack.lastIndexOf('draft');
  if(idx>=0)v.stack=v.stack.slice(0,idx+1);return go(v,'draft');
 }
 else if(a==='save-name'){const n=v.el.querySelector('[data-field="editName"]').value.trim();const username=v.el.querySelector('[data-field="editUsername"]').value.trim().replace(/^@/,'').toLowerCase();if(!n||!/^\w{3,24}$/.test(username))return;v.name=n;v.username=username;return handle(v,'back');}
 else if(a==='add'){if(v.draftPrompts.length<10)v.draftPrompts.push('');render(v);const inputs=v.el.querySelectorAll('[data-field^="q-"]');return inputs[inputs.length-1].focus();}
 else if(a==='confirm'){if(!validDraft(v)||!unique(v).size)return;v.committed={title:v.draftTitle,to:[...unique(v)]};v.stack=['sent'];return render(v,true);}
 else if(a==='my-rounds'){v.homeTab=1;v.stack=['home'];return render(v,true);}
 else if(a==='requests'){v.friendsTab=1;return go(v,'friends');}
 else return go(v,a);
 render(v);
 v.el.querySelector('[data-act="'+a+'"]')?.focus({preventScroll:true});
}
for(const v of views){
 v.el.addEventListener('click',e=>{const b=e.target.closest('button[data-act]');if(b&&!b.disabled)handle(v,b.dataset.act);});
 v.el.addEventListener('input',e=>{const {field,pick,pref}=e.target.dataset;
  if(v.gallery&&galleryInput(v,e.target))return;
  if(field==='library'){v.query=e.target.value;v.el.querySelector('[data-matches]').innerHTML=libraryItems(v);return;}
  if(pick){e.target.checked?v.chosen.add(pick):v.chosen.delete(pick);v.el.querySelector('[data-total]').textContent=total(v);v.el.querySelector('[data-act="confirm"]').disabled=!unique(v).size;}
  if(pref!==undefined)v.pref[Number(pref)]=e.target.checked;
  if(field==='editName'||field==='editUsername'){v.el.querySelector('[data-act="save-name"]').disabled=!v.el.querySelector('[data-field="editName"]').value.trim()||!/^@?\w{3,24}$/.test(v.el.querySelector('[data-field="editUsername"]').value.trim());return;}
  if(field==='draftTitle')v.draftTitle=e.target.value;
  if(field?.startsWith('q-'))v.draftPrompts[Number(field.slice(2))]=e.target.value;
  if(field&&v.el.querySelector('[data-act="audience"]'))v.el.querySelector('[data-act="audience"]').disabled=!validDraft(v);
 });render(v);
}
if(document.getElementById('compare')){
document.getElementById('compare').onclick=e=>{const v=views[0];v.baseline=!v.baseline;v.stack=['profile'];document.getElementById('profilelabel').textContent=v.baseline?'Current Profile · reconstructed from source':'Find a past vote';e.currentTarget.setAttribute('aria-pressed',v.baseline);e.currentTarget.textContent=v.baseline?'Show proposed Profile':'Compare current Profile';render(v);};
document.getElementById('dark').onclick=e=>{e.currentTarget.setAttribute('aria-pressed',document.body.classList.toggle('dark'));};
}
