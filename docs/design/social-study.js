const icon=k=>'<svg class="ico '+(k==='chev'?'chev':'')+'" viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sticker=k=>'<span class="sticker '+k+'" aria-hidden="true"></span>';
const photo='assets/karaoke.webp';
const people=['Jules','Sam','Noor','Alex'];
const groups=[{name:'Karaoke crew',members:['Jules','Sam']},{name:'Friday regulars',members:['Sam','Noor','Alex']}];
const packs=[
 {id:'t-1',title:'Karaoke night',art:'tape',color:'karaoke',prompts:['Song choice','Sing-along value','Would sing again']},
 {id:'t-2',title:'Pizza night',art:'pizza',color:'food',prompts:['Flavor','Crust','Would order again']},
 {id:'6986dde7-62c6-4560-8431-67f2d9eaecf6',title:'Game night',art:'dice',color:'game',prompts:['First impressions','Fun with friends','Play again']}
];
const directoryPack={id:'jules-game-night',title:'Game night',topic:'games',author:'jules',prompts:packs[2].prompts};
const menu=[['Voting history','activity','time'],['Friends','friends','friends'],['Groups','groups','groups'],['Templates','templates','sheets'],['Notification settings','preferences','bell'],['Settings and privacy','settings','settings']];
const button=(label,action,cls='primary',attr='')=>'<button class="'+cls+'" data-act="'+action+'" '+attr+'>'+label+'</button>';
const row=(label,detail,action,glyph='')=>'<button class="listbtn" data-act="'+action+'">'+(glyph?icon(glyph):'')+'<span><strong>'+esc(label)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span>'+icon('chev')+'</button>';
const title=t=>'<h2 tabindex="-1">'+esc(t)+'</h2>';
const avatar=(v)=>'<span class="avatar" aria-hidden="true">'+esc(v.split(' ').map(s=>s.charAt(0)).slice(0,2).join(''))+'</span>';
const make=(key,screen)=>({el:document.getElementById(key),key,stack:[screen],name:'Milo Park',username:'milopark',request:'pending',tab:0,query:'',pack:packs[0],expandedListing:false,draftTitle:'Friday night set',photoCollapsed:false,draftPrompts:[],pendingGroup:0,chosen:new Set(),count:3,friendsTab:0,homeTab:0,pref:[true,true,false],baseline:false,committed:null});
const views=[make('personal','profile'),make('host','templates'),make('voter','result')];
const phoneHeader=(v,screen)=>{
 const root=v.stack.length===1;
 if(v.gallery&&screen==='home')return '<div class="top homebrand"><span class="word">how u liking<b>?</b></span><span class="space"></span>'+button(icon('bell'),'bell','bellAction','aria-label="Notifications"')+'</div>';
 const titles={profile:'Profile',edit:'Edit profile',activity:'Voting history',result:'Round results',hostresult:'Host results',hostClosed:'Host results',templates:'Templates',preview:'Template preview',savedTemplate:v.justSavedTemplate?'Template saved':'Template preview',home:'Home',draft:'New round',audience:'Send to',sent:'Round sent',friends:'Friends',groups:'Groups',members:'Group members',settings:'Settings and privacy',preferences:'Notification settings',bell:'Notifications',requests:'Friend requests'};
 const entryParent=root&&['templates','result'].includes(screen)?(screen==='templates'?'profile':'activity'):null;
 const templatePreview=['preview','savedTemplate'].includes(screen);
 const backLabel=templatePreview?'Back to Templates':['newTemplate','editTemplate'].includes(screen)?'Cancel editing':'Back';
 const left=entryParent?button(icon('back'),'entry-'+entryParent,'back','aria-label="Back to '+(entryParent==='profile'?'Profile':'Voting history')+'"'):root?'':button(icon('back'),'back','back','aria-label="'+backLabel+'"');
 const right=screen==='home'?button(icon('bell'),'bell','smallbtn','aria-label="Notifications"'):'';
 const named=templatePreview||['profile','result','hostresult','hostClosed','members'].includes(screen);
 if(!named&&!left&&!right)return '<div style="height:16px;flex:none"></div>';
 return '<div class="top">'+left+'<strong'+(templatePreview?' role="heading" aria-level="2" tabindex="-1" data-preview-heading':'')+'>'+(named?esc(titles[screen]):'')+'</strong><span class="space"></span>'+right+'</div>';
};
const tabbar=(screen)=>'<nav class="tabbar" aria-label="App navigation">'+[['home','home','Home'],['draft','plus','New round'],['profile','person','Profile']].map(([a,i,l])=>'<button data-act="tab-'+a+'" '+(screen===a?'aria-current="page"':'')+'><span class="tabicon">'+icon(i)+'</span>'+l+'</button>').join('')+'</nav>';
const switcher=(items,selected,act)=>'<div class="switch">'+items.map((s,i)=>button(esc(s),act+i,'','aria-pressed="'+(i===selected)+'"')).join('')+'</div>';
const searchControls=(label,field,value,action='',summary='')=>'<div class="search-controls"><div class="search-row"><label class="search-field">'+icon('search')+
 '<input type="search" data-field="'+field+'" aria-label="'+label+'" placeholder="'+label+'" value="'+esc(value)+'"></label>'+action+'</div>'+summary+'</div>';
const notice=t=>'<div class="note">'+esc(t)+'</div>';
const contentGroup=(heading,content,divided=false)=>'<section class="content-group'+(divided?' section-break':'')+'"><h3 class="section">'+heading+'</h3>'+content+'</section>';
const favouriteButton=(active,action)=>button(icon('couples'),action,'template-heart'+(active?' is-favourite':''),
 'aria-label="'+(active?'Remove from favourites':'Add to favourites')+'"');
const questionCount=p=>p.prompts.length+(p.prompts.length===1?' question':' questions');
const templateArt=p=>p.art?sticker(p.art):icon(p.topic??'sheets');
const cover=(p,interactive=false)=>'<'+(interactive?'button data-act="pick-'+p.id+'"':'div')+' class="cover '+(p.color??'plain')+'">'+
 (p.art?templateArt(p):'<span class="coverGlyph">'+templateArt(p)+'</span>')+
 '<span class="coverTitle">'+esc(p.title)+'</span><span class="meta">'+questionCount(p)+(interactive?' · Preview '+icon('chev'):'')+'</span></'+(interactive?'button':'div')+'>';
const templateSamples=(p,detail)=>p.prompts.slice(0,2).map(q=>'<span class="sample-prompt">'+esc(q)+'</span>').join('')+
 (detail?'<small>'+esc(detail)+'</small>':'')+'<b class="preview-questions">Preview '+(p.prompts.length>2?'all ':'')+questionCount(p)+'</b>';
const smallPack=(p,action='pick-'+p.id,detail='',attrs='')=>'<button class="template" data-act="'+action+'" '+attrs+'><span class="miniart '+(p.color??'')+'">'+templateArt(p)+'</span><span><strong>'+esc(p.title)+'</strong>'+templateSamples(p,detail)+'</span>'+icon('chev')+'</button>';
function profile(v){
 if(v.baseline)return '<div class="current"><div class="identity">'+avatar(v.name)+'<div><strong>'+esc(v.name)+'</strong><p class="sub">@'+esc(v.username)+'</p></div><span class="space"></span>'+button('Edit','edit','smallbtn')+'</div>'+menu.map(([l,a,i])=>row(l,'',a,i)).join('')+'</div>';
 return '<div class="poster">'+avatar(v.name)+button('Edit','edit','edit','aria-label="Edit profile"')+'<span class="name">'+esc(v.name)+'</span><span>@'+esc(v.username)+'</span>'+sticker('star')+'</div>'+
  '<div class="quick">'+[['Voting history','Votes you cast','time','activity'],['Templates','Saved questions','sheets','templates']].map(([l,s,i,a])=>button(icon(i)+'<span><strong>'+l+'</strong><small>'+s+'</small></span>',a,'')).join('')+'</div>'+
  contentGroup('Your people',row('Friends','','friends','friends')+row('Groups','','groups','groups'),v.gallery)+
  contentGroup('Account',row('Notification settings','','preferences','bell')+row('Settings and privacy','','settings','settings'),v.gallery);
}
const field=(label,value,key)=>'<label class="field">'+esc(label)+'<input data-field="'+key+'" value="'+esc(value)+'" maxlength="120"></label>';
function questionFields(v, prefix, questions){
 return questions.map((prompt,i)=>{
  const key=prefix+'-'+i, id=v.key+'-'+key, label='Question '+(i+1), error=v.fieldErrors?.[key];
  const move=(text,operation,glyph)=>button(icon(glyph)+text,'question-'+operation+'-'+key,'secondary');
  const handle=questions.length>1?'<details class="question-menu" name="'+v.key+'-questions"><summary aria-label="Reorder '+label.toLowerCase()+'">'+icon('reorder')+'</summary><div>'+
   (i>0?move('Move question up','up','move-up'):'')+(i+1<questions.length?move('Move question down','down','move-down'):'')+move('Remove question…','confirm','delete')+'</div></details>':'';
  return '<div class="question-field"><label class="question-label" for="'+id+'">'+label+'</label><div class="question-input-row">'+
   '<textarea id="'+id+'" data-field="'+key+'" maxlength="120" rows="1"'+(error?' aria-invalid="true" aria-describedby="'+id+'-error"':'')+'>'+esc(prompt)+'</textarea>'+handle+'</div>'+
   (error?'<div class="field-error">'+warningCopy(error,'id="'+id+'-error"')+'</div>':'')+'</div>';
 }).join('');
}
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
 if(v.tab===0){
  if(v.gallery){
   function card(p,action,storage,options=''){
    const match=p.title.toLowerCase().includes(q)?'':p.prompts.find(prompt=>prompt.toLowerCase().includes(q));
    if(match===undefined)return '';
    const detail=match?storage+' · “'+match+'”':storage;
    return '<div class="template-listing template-paper personal-card">'+templateHighlight(p,0,action,detail)+options+'</div>';
   }
   const personal=v.personalTemplate;
   const own=personal?card(personal,'openSavedTemplate',personal.storage,
    button(icon('down'),'openTemplateOptions','template-heart','aria-label="Options for '+esc(personal.title)+'"')):'';
   const saved=directoryExamples.filter(p=>v.directorySaves.has(p.id))
    .map(p=>card(p,'openDirectoryCopy-'+p.id,'Saved copy · On this phone')).join('');
   return own+saved||(q?'<p class="sub">No matching templates.</p>'+button('Clear search','clearLibrarySearch','secondary'):notice('No templates yet.'));
  }
  const starters=packs.filter(p=>p.title.toLowerCase().includes(q));
  const personal=v.personalTemplate?.title.toLowerCase().includes(q)?v.personalTemplate:null;
  const own=personal?smallPack(personal,'openSavedTemplate',personal.storage):'';
  return own+starters.map(p=>p.id===packs[0].id&&!q?cover(p,true):smallPack(p)).join('')||notice('No matching templates.');
 }
 if(v.gallery)return galleryDirectory(v,q);
 if((v.tab===2&&v.directoryFavourite===false)||(!directoryPack.title.toLowerCase().includes(q)&&!(v.tab===1&&q==='@'+directoryPack.author)))return notice(v.tab===2?'No matching favourites.':'No matching templates.');
 return '<p class="section">'+(v.tab===1?'From the directory':'Favourited listings')+'</p><div class="template-listing">'+
  smallPack(directoryPack,'toggleListing','Template rating 4.5 out of 5 (8 ratings)','aria-expanded="'+v.expandedListing+'"')+
  favouriteButton(v.directoryFavourite!==false,'toggleDirectoryFavourite')+'</div>'+
  '<p class="sub">@'+directoryPack.author+'</p>'+(v.expandedListing?templateQuestions(directoryPack)+button('Use template','useListing'):'');
}
function templates(v){
 const label=v.tab===0?'Search templates':'Search titles or @username';
 const filter=v.gallery&&v.tab!==0;
 return (v.gallery?glyphBanner('Templates','sheets'):title('Templates'))+switcher(['My templates','Discover','Favourites'],v.tab,'lib-')+
  searchControls(label,'library',v.query,
   filter?button(icon('settings'),'openDirectorySort','search-filter','aria-label="Filter and sort" aria-pressed="'+directoryFilterActive(v)+'"'):'',
   filter?'<p class="search-summary" data-filter-summary>'+esc(directoryFilterSummary(v))+'</p>':'')+
  (v.gallery&&v.tab===0?button('New template','newTemplate','primary new-template'):'')+
  '<div data-matches>'+libraryItems(v)+'</div>';
}
const templateQuestions=p=>'<section class="template-form-section"><h3>Questions in this set</h3><div>'+p.prompts.map((q,i)=>'<div class="scorerow template-question"><strong>'+(i+1)+'.</strong><span>'+esc(q)+'</span></div>').join('')+'</div></section>';
function draft(v){
 const photoSection=v.gallery?'<section class="draft-canvas-reference'+(v.photoCollapsed?' compact':'')+'"><div class="hrow draft-canvas-toolbar"><strong>Round photo</strong><span>Text &nbsp; Draw &nbsp; '+icon('more')+'</span></div>'+
  '<img src="'+photo+'" class="draft-canvas-photo" alt="Selected karaoke microphone photo">'+
  '<p class="hint">Drag to move · Pinch to zoom</p>'+
  '<div class="draft-canvas-previews">'+[['Thumbnail','square'],['Home poster','wide']].map(([label,shape])=>
   '<figure><img src="'+photo+'" class="'+shape+'" alt=""><figcaption>'+label+'</figcaption></figure>').join('')+'</div>'+
  '<div class="draft-photo-sources" aria-hidden="true"><span class="secondary draft-change-photo">'+icon('photos')+'Change photo</span>'+
  '<span class="ghost draft-change-photo">'+icon('camera')+'Take photo</span></div>'+
  '<div class="draft-compact"><img src="'+photo+'" alt="Selected karaoke microphone photo">'+button(icon('edit')+'Edit photo','editPhoto','secondary')+'</div></section>'
  :'<div class="hrow" style="gap:10px"><img src="'+photo+'" class="detailphoto" alt="Selected karaoke microphone photo"><strong>Round photo</strong></div>';
 return (v.gallery?banner('New round','new-round-sticker'):title('New round'))+photoSection+field('What are we rating?',v.draftTitle,'draftTitle')+
 '<div class="hrow spaced section section-break">Questions'+button('Use a template','templates','secondary draft-templates')+'</div>'+
 questionFields(v,'q',v.draftPrompts)+button(v.draftPrompts.length?'Add another question':'Add a question','add','ghost',v.draftPrompts.length>=10?'disabled':'')+
 (v.gallery?button(icon('time')+(v.roundDeadline?'Closes ':'Closes in ')+esc(closingLabel(v).replace(' after publication','')),'openClosing','ghost closing-trigger section-break'):'')+
 '<div class="draft-next">'+button(v.chosen.size?'Review recipients':'Choose friends','audience','primary',validDraft(v)?'':'disabled')+'</div>';
}
const validDraft=v=>!!v.draftTitle.trim()&&v.draftPrompts.length>0&&v.draftPrompts.every(p=>p.trim());
function audience(v){
 const section=v.gallery?'section section-break audience-heading':'section';
 return (v.gallery?banner('Send to','group-sticker'):title('Send to'))+'<div class="hrow draft-recipient-title"><img src="'+photo+'" alt=""><strong>'+esc(v.draftTitle)+'</strong></div><p class="'+section+'">Saved groups</p>'+groupsFor(v).map((g,i)=>pickRow('g'+i,g.name,g.members.length+' members',v.chosen.has('g'+i))).join('')+'<p class="'+section+'">Friends</p>'+eligiblePeople(v).map((p,i)=>pickRow('p'+i,p,'',v.chosen.has('p'+i))).join('')+'<div class="form-actions"><p class="hint" aria-live="polite" data-total></p>'+button(sendLabel(v),'confirm','primary',unique(v).size?'':'disabled')+'</div>';
}
function sendLabel(v){const n=unique(v).size;return n?'Send to '+n+(n===1?' friend':' friends'):'Send round';}
function updateAudience(v){
 const included=unique(v);
 eligiblePeople(v).forEach((name,i)=>{
  const key='p'+i, input=v.el.querySelector('[data-pick="'+key+'"]');
  const viaGroup=included.has(name)&&!v.chosen.has(key);
  input.checked=included.has(name);
  input.disabled=viaGroup;
  const label=input.parentElement.querySelector('span');
  label.textContent=viaGroup?name+' · Included via group':name;
 });
 v.el.querySelector('[data-total]').textContent=total(v);
 const send=v.el.querySelector('[data-act="confirm"]');
 send.disabled=!included.size;
 send.textContent=sendLabel(v);
}
function total(v){return 'Private · '+unique(v).size+' selected';}
function screenContent(v,s){
 if(v.gallery){const extra=galleryScreen(v,s);if(extra!==undefined)return extra;}
 switch(s){
 case 'profile':return profile(v);
 case 'edit':return title('Edit profile')+avatar(v.name)+'<p class="hint">Profile photo · Optional. Visible to your friends.</p>'+(v.gallery?'<div class="form-break"></div>':'')+field('Display name',v.name,'editName')+field('Username',v.username,'editUsername')+'<div class="form-actions">'+button('Save changes','save-name')+'</div>';
 case 'activity':return title('Voting history')+'<p class="sub">Rounds you voted in</p>'+row('Friday night set','Jules · Your ratings saved','result','time');
 case 'result':return result(v,false);
 case 'hostresult':return result(v,true);
 case 'templates':return templates(v);
 case 'preview':return cover(v.pack)+templateQuestions(v.pack)+button('Use template','import');
 case 'draft':return draft(v);
 case 'audience':return audience(v);
 case 'sent':return '<div class="sent">'+sticker('star').replace('sticker ','sticker successArt ')+title('Round sent')+'<h3>'+esc(v.committed.title)+'</h3><p class="hint">Invited '+v.committed.to.length+(v.committed.to.length===1?' friend.':' friends.')+'</p>'+button('Go to My rounds','my-rounds')+'</div>';
 case 'friends':return title('Friends')+switcher(['Your friends','Requests'],v.friendsTab,'fr-')+(v.friendsTab?(v.request==='pending'?'<p class="section">Received</p><div class="readrow">'+avatar('River')+'<span><strong>River</strong><br><span class="sub">Wants to be friends</span></span></div>'+button('Accept request','accept')+button('Decline request','decline','secondary'):notice(v.request==='accepted'?'Request accepted. River is now in Your friends.':'Request declined.')):items(v.request==='accepted'?[...people,'River']:people));
 case 'groups':return title('Groups')+groups.map((g,i)=>row(g.name,g.members.length+' members','group-'+i,'groups')).join('');
 case 'members':return title(groups[v.pendingGroup].name)+'<p class="sub">Members of this saved group</p>'+items(groups[v.pendingGroup].members);
 case 'settings':return title('Settings and privacy')+row('Edit profile','','edit','person')+row('Notification settings','','preferences','bell')+'<p class="section">Other account controls</p>'+['Change email','Blocked accounts','Diagnostics','Delete account'].map(t=>'<div class="readrow">'+esc(t)+'</div>').join('');
 case 'preferences':return (v.gallery?banner('Notification settings','bell-sticker'):title('Notification settings'))+contentGroup('This phone',
  '<label class="pick"><span>Push on this phone<br><small class="sub">Phone alerts are off in this version. You can still find invites and updates under the bell on Home.</small></span><input type="checkbox" role="switch" disabled></label>')+
  contentGroup('Account categories','<p class="hint">These choices apply to all your subscribed devices.</p>'+
  [['Friend activity','Requests and accepted friends'],['Round invites','When someone invites you to vote'],['Round updates','The first vote and the end of voting']].map(([label,detail],i)=>
   '<label class="pick"><span>'+label+'<br><small class="sub">'+detail+'</small></span><input data-pref="'+i+'" type="checkbox" role="switch" '+(v.pref[i]?'checked':'')+'></label>').join(''),v.gallery);
 case 'home':return title('Home')+switcher(['To vote','My rounds'],v.homeTab,'hm-')+(v.homeTab?(v.committed?notice('Round sent.')+row(v.committed.title,'No ratings yet · 0 of '+v.committed.to.length+' voted','hostresult','time'):row('Friday night set','Hosted by you · 3 of 5 voted','hostresult','time')):notice('You’re all caught up. New invitations from your friends will appear here.'));
 case 'bell':return title('Notifications')+(v.request==='pending'?row('Friend request','River wants to be friends','requests','friends'):notice('You’re up to date.'));
 default:return '';
 }
}
function render(v,focus=false){
 const s=v.stack.at(-1);
 if(v.gallery){
   const accent=galleryAccents[s];
   if(accent)v.el.dataset.accent=accent;
   else delete v.el.dataset.accent;
 }
 const homeSegments=v.gallery&&s==='home'?'<div class="home-switcher">'+switcher(['To vote','My rounds'],v.homeTab,'hm-')+'</div>':'';
 v.el.innerHTML=phoneHeader(v,s)+homeSegments+'<div class="scroll" tabindex="-1" aria-label="Screen content">'+screenContent(v,s)+'</div>'+(['home','profile'].includes(s)?tabbar(s):'')+
   (v.gallery&&s==='draft'&&v.closingChoice?closingDialog(v):'')+
   (v.gallery&&s==='templates'?(v.templateOptions?templateOptions(v):v.templateSortOpen?templateSortDialog(v):''):'');
 if(s==='audience')updateAudience(v);
 if(focus)(v.el.querySelector('[data-preview-heading]')??v.el.querySelector('.scroll')).focus({preventScroll:true});
}
function go(v,s){if(v.stack.at(-1)!==s)v.stack.push(s);render(v,true);}
function importPrompts(v,p){
 const idx=v.stack.lastIndexOf('draft');
 if(idx>=0&&!v.untouchedStarter&&v.draftPrompts.length&&!window.confirm('Replace the questions in this draft?'))return;
 v.untouchedStarter=false;v.draftPrompts=p.prompts.slice();
 if(idx>=0)v.stack=v.stack.slice(0,idx+1);return go(v,'draft');
}
function handle(v,a){
 if(a.startsWith('question-')){
  const [,operation,prefix,number]=a.split('-');
  if(operation==='confirm'){
   if(window.confirm('Remove question '+(Number(number)+1)+'?'))handle(v,'question-remove-'+prefix+'-'+number);
   return;
  }
  if(prefix==='q')v.untouchedStarter=false;
  const questions=prefix==='q'?v.draftPrompts:v.templateQuestions;
  const index=Number(number), next=index+(operation==='up'?-1:1);
  if(operation==='remove')questions.splice(index,1);
  else questions.splice(next,0,...questions.splice(index,1));
  if(v.fieldErrors){
   const invalidQuestions=Object.keys(v.fieldErrors).filter(key=>key.startsWith(prefix+'-'));
   if(invalidQuestions.length){
    invalidQuestions.forEach(key=>delete v.fieldErrors[key]);
    questions.forEach((value,i)=>{if(!value.trim())v.fieldErrors[prefix+'-'+i]='Enter a question.';});
   }
  }
  render(v);
  const field=v.el.querySelector('[data-field="'+prefix+'-'+(operation==='remove'?Math.min(index,questions.length-1):next)+'"]');
  return (operation==='remove'?field??v.el.querySelector('[data-act="'+(prefix==='q'?'add':'addTemplateQ')+'"]'):field.closest('.question-field').querySelector('summary'))?.focus();
 }
 if(v.gallery&&v.stack.at(-1)==='draft'){
   if(a==='editPhoto'){v.photoCollapsed=false;return render(v,true);}
   if(a==='openClosing'||a==='templates')v.photoCollapsed=true;
 }
 if(v.gallery&&galleryAction(v,a))return;
 if(a==='accept'||a==='decline'){v.request=a==='accept'?'accepted':'declined';return render(v,true);}
 if(a==='back'){if(v.stack.length>1)v.stack.pop();return render(v,true);}
 if(a.startsWith('entry-')){v.stack=a==='entry-profile'?['profile']:['profile','activity'];return render(v,true);}
 if(a.startsWith('tab-')){v.stack=[a.slice(4)];return render(v,true);}
 if(a.startsWith('pick-')){v.pack=packs.find(p=>p.id===a.slice(5));return go(v,'preview');}
 if(a.startsWith('lib-')){v.tab=Number(a.slice(4));v.query='';v.expandedListing=false;v.searchSort=undefined;v.directoryPreview=null;v.directoryTags=[];v.directoryMinRating=undefined;}
 else if(a==='toggleListing')v.expandedListing=!v.expandedListing;
 else if(a==='toggleDirectoryFavourite')v.directoryFavourite=v.directoryFavourite===false;
 else if(a==='useListing')return importPrompts(v,directoryPack);
 else if(a.startsWith('fr-'))v.friendsTab=Number(a.slice(3));
 else if(a.startsWith('hm-')){
   const next=Number(a.slice(3));
   if(v.gallery){
     v.homeOffsets??=[0,0];
     v.homeOffsets[v.homeTab]=v.el.querySelector('.scroll').scrollTop;
     v.homeTab=next;
     render(v);
     v.el.querySelector('.scroll').scrollTop=v.homeOffsets[next];
     v.el.querySelector('[data-act="'+a+'"]').focus({preventScroll:true});
     return;
   }
   v.homeTab=next;
 }
 else if(a.startsWith('count-'))v.count=Number(a.slice(6))+2;
 else if(a.startsWith('group-')){v.pendingGroup=Number(a.slice(6));return go(v,'members');}
 else if(a==='import')return importPrompts(v,v.pack);
 else if(a==='save-name'){const n=v.el.querySelector('[data-field="editName"]').value.trim();const username=v.el.querySelector('[data-field="editUsername"]').value.trim().replace(/^@/,'').toLowerCase();if(!n||!/^\w{3,24}$/.test(username))return;v.name=n;v.username=username;return handle(v,'back');}
 else if(a==='add'){v.untouchedStarter=false;if(v.draftPrompts.length<10)v.draftPrompts.push('');render(v);const inputs=v.el.querySelectorAll('[data-field^="q-"]');return inputs[inputs.length-1].focus();}
 else if(a==='confirm'){if(!validDraft(v)||!unique(v).size)return;v.committed={title:v.draftTitle,to:[...unique(v)]};v.homeTab=1;v.stack=['home'];return render(v,true);}
 else if(a==='my-rounds'){v.homeTab=1;v.stack=['home'];return render(v,true);}
 else if(a==='requests'){v.friendsTab=1;return go(v,'friends');}
 else return go(v,a);
 render(v);
 v.el.querySelector('[data-act="'+a+'"]')?.focus({preventScroll:true});
}
for(const v of views){
 v.el.addEventListener('focusin',e=>{
  if(!v.gallery||v.stack.at(-1)!=='draft'||!e.target.matches('[data-field="draftTitle"],[data-field^="q-"]'))return;
  v.photoCollapsed=true;
  v.el.querySelector('.draft-canvas-reference').classList.add('compact');
 });
 v.el.addEventListener('click',e=>{const b=e.target.closest('button[data-act]');if(b&&!b.disabled)handle(v,b.dataset.act);});
 v.el.addEventListener('input',e=>{const {field,pick,pref}=e.target.dataset;
  if(v.gallery&&galleryInput(v,e.target))return;
  if(field==='library'){
   v.query=e.target.value;v.expandedListing=false;v.searchSort=undefined;v.directoryPreview=null;
   v.el.querySelector('[data-matches]').innerHTML=libraryItems(v);
   const summary=v.el.querySelector('[data-filter-summary]');
   if(summary){
    summary.textContent=directoryFilterSummary(v);
    v.el.querySelector('[data-act="openDirectorySort"]').setAttribute('aria-pressed',directoryFilterActive(v));
   }
   return;
  }
  if(pick){e.target.checked?v.chosen.add(pick):v.chosen.delete(pick);updateAudience(v);}
  if(pref!==undefined)v.pref[Number(pref)]=e.target.checked;
  if(field==='editName'||field==='editUsername'){v.el.querySelector('[data-act="save-name"]').disabled=!v.el.querySelector('[data-field="editName"]').value.trim()||!/^@?\w{3,24}$/.test(v.el.querySelector('[data-field="editUsername"]').value.trim());return;}
  if(field?.startsWith('q-'))v.untouchedStarter=false;
  if(field==='draftTitle')v.draftTitle=e.target.value;
  if(field?.startsWith('q-')||field?.startsWith('templateQ-')){
   const [prefix,number]=field.split('-'), index=Number(number);
   const questions=prefix==='q'?v.draftPrompts:v.templateQuestions;
   const hadText=Boolean(questions[index].trim()), value=e.target.value;
   questions[index]=value;
   if(hadText&&!value.trim()&&window.confirm('Remove question '+(index+1)+'?'))return handle(v,'question-remove-'+field);
  }
  if(field&&v.el.querySelector('[data-act="audience"]'))v.el.querySelector('[data-act="audience"]').disabled=!validDraft(v);
 });render(v);
}
if(document.getElementById('compare')){
document.getElementById('compare').onclick=e=>{const v=views[0];v.baseline=!v.baseline;v.stack=['profile'];document.getElementById('profilelabel').textContent=v.baseline?'Earlier list layout':'Find a past vote';e.currentTarget.setAttribute('aria-pressed',v.baseline);e.currentTarget.textContent=v.baseline?'Show Profile poster':'Compare earlier layout';render(v);};
document.getElementById('dark').onclick=e=>{e.currentTarget.setAttribute('aria-pressed',document.body.classList.toggle('dark'));};
}
