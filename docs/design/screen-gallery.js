const journeys = [
  {name:'Rounds', start:['home','bell','result'], screens:[
    ['home','Home','Try Closed or All in the voting filters. Switch to My rounds to filter the rounds you hosted.'],
    ['bell','Notifications','Open an invite or friend request. To try a failed page, load earlier notifications, then retry.'],
    ['result','Saved round','Read the average and say how many people voted, then find the score you personally gave.'],
    ['ballot','Vote','Try a zero and leave another question unanswered. Review becomes available after every answer.'],
    ['ballotreview','Review ratings','Check what the host can see, then edit or submit the sample ballot.'],
    ['hostresult','Host results','Open a named ballot from a host’s result.'],
    ['hostClosed','Closed host results','Compare the host’s two named ballots with the voter’s Closed below threshold view.'],
    ['below','Two ballots','A voter can read their own scores while the group average is still private.'],
    ['closed','Closed below threshold','Closing the round below three ballots keeps the group average private.'],
    ['missed','Voting ended','An invited friend who missed the vote gets a clear ending.']]},
  {name:'Create & send',start:['draft','audience','pendingSend'],screens:[
    ['draft','New round','Frame a photo in the draft and check the thumbnail before choosing friends.'],
    ['preview','Template preview','Read the prompts in order and return to an editable draft.'],
    ['audience','Private audience','Select a friend and then their group. Check who is included and count the unique friends before sending.'],
    ['sending','Sending round','Compare the photo progress ring with the three send steps.'],
    ['pendingSend','Uncertain send','Check the existing attempt to recover its confirmed result.'],
    ['sent','Recovered send','Check a previously confirmed send and reopen the round from My rounds.']]},
  {name:'Friends & groups',start:['friends','groups','addFriend'],screens:[
    ['friends','Friends','Switch to Requests, accept River, then find River among your friends.'],
    ['groups','Groups','A named group has a headcount. Open it to review membership.'],
    ['members','Group members','Review a saved group before changing it. Changes here apply to future sends.'],
    ['addFriend','Add friends','Look up @casey, send a friend request, then find it in Requests.'],
    ['newGroup','New group','Name a group, choose its members, then use it in a future audience.'],
    ['editGroup','Edit group','Make a selection, save, then check the revised member count.']]},
  {name:'Join from a link',start:['landing','verifyCode','setup'],screens:[
    ['landing','Invitation link','Start signed out. Private round details appear after the example sign-in and profile setup.'],
    ['signIn','Email sign-in','Continue with the sample address to review the code-entry screen.'],
    ['verifyCode','Check your email','Use the sample code 246810. Try a mistyped code first to see the inline recovery.'],
    ['setup','Set up Profile','Choose a display name and handle. Finish to return to the original invitation.'],
    ['friendLink','Friend invitation','Follow a friend link through sign-in, then decide whether to accept River.'],
    ['templateLink','Shared template link','Sign in to see a shared set of prompts, then start a draft with them.'],
    ['unavailable','Unavailable link','A revoked invitation or a different account opens a neutral screen.']]},
  {name:'Account & privacy',start:['settings','preferences','download'],screens:[
    ['settings','Settings and privacy','Identity, notifications and safety each have a named destination.'],
    ['preferences','Notification settings','The device’s push status and the account’s category switches have separate sections.'],
    ['download','Download my data','Request a sample archive with code 246810. Check its status to see how the private link arrives.'],
    ['moderation','Moderation decisions','Open a removal and request a human review. Return to the list to check its status.'],
    ['haptics','Haptic feedback','Choose an intensity and preview a pattern. This study shows the feedback without vibrating.'],
    ['analytics','Product analytics','Allow measurement, then withdraw consent. Check the account status after each choice.'],
    ['blocked','Blocked accounts','Review an unblock action. The account will need a new friend request.'],
    ['changeEmail','Change email','Verify the current address, then the new one. Use the sample code 246810 for each step.'],
    ['diagnostics','Diagnostic sharing','Technical diagnostics and crash reports are independent choices.'],
    ['deleteAccount','Delete account','Review the consequence and leave through Keep account.']]},
  {name:'Profile & templates',start:['profile','templates','activity'],screens:[
    ['profile','Profile','Find a vote you cast or reopen a set of prompts.'],
    ['templates','Templates','Preview a saved template, browse the directory or create a question set.'],
    ['discover','Discover templates','Choose View questions on a listing or filter the directory by minimum rating.'],
    ['activity','Voting history','Open your private saved ballot, then return to the history list.'],
    ['newTemplate','New template','Name your question set, edit its prompts and choose where to save it.'],
    ['templateOptions','Template options','Favourite a listed template or open the editor from its management buttons.'],
    ['editTemplate','Edit template','Check the dividers between questions, save location, and description and tags.'],
    ['edit','Edit profile','Update a display name or @username and return to the personal card.']]}
];
const galleryAccents = {
  home: 'home',
  friends: 'rose', addFriend: 'rose-detail', requestDetail: 'rose-detail', linkSender: 'rose-detail', linkAccepted: 'rose-detail',
  groups: 'lavender', activity: 'lavender', settings: 'lavender',
  members: 'lavender-detail', newGroup: 'lavender-detail', editGroup: 'lavender-detail', verifyCode: 'lavender-detail',
  changeEmail: 'lavender-detail', currentEmailCode: 'lavender-detail', newEmailCode: 'lavender-detail',
  download: 'lavender-detail', moderation: 'lavender-detail', decision: 'lavender-detail', haptics: 'lavender-detail',
  diagnostics: 'lavender-detail', blocked: 'lavender-detail', unblockConfirm: 'lavender-detail', analytics: 'lavender-detail',
  deleteAccount: 'lavender-detail', setup: 'profile-detail', edit: 'profile-detail',
  bell: 'mint', preferences: 'mint-detail',
  templates: 'sky', newTemplate: 'sky-detail', editTemplate: 'sky-detail', preview: 'sky-detail', savedTemplate: 'sky-detail', sharedQuestions: 'sky-detail',
  draft: 'coral', sent: 'coral',
  audience: 'coral-detail', sending: 'coral-detail', pendingSend: 'coral-detail', ballot: 'coral-detail', ballotreview: 'coral-detail',
  result: 'coral-detail', hostresult: 'coral-detail', hostClosed: 'coral-detail', below: 'coral-detail', closed: 'coral-detail', missed: 'coral-detail',
  unavailable: 'coral-detail', namedBallots: 'coral-detail', individual: 'coral-detail',
};
const queries = Array.from(document.querySelectorAll('.lanehead select'));
const notes = Array.from(document.querySelectorAll('.lane .cap'));
const themeButtons = Array.from(document.querySelectorAll('[data-mode]'));
let journeyIndex = 0;
let mode = 'mixed';
const prompts = packs[0].prompts;
const closedTitle='Friday night karaoke with friends';
const hostBallots=[[4,5,4],[4,5,5],[4,4,3]];
const mean=values=>values.reduce((sum,n)=>sum+n,0)/values.length;
const roundAverage=ballots=>mean(ballots.flat());
const summaryCards = (v, host, state) => {
  if(state==='hostresult' && v.committed) return result(v,true);
  const closed=state==='closed'||state==='hostClosed';
  const count=closed||state==='below'?2:host?hostBallots.length:v.count;
  const visible=host||count>=3;
  const values=v.submitted||hostBallots[0];
  const ballots=hostBallots.slice(0,count);
  const scores=prompts.map((_,i)=>mean(ballots.map(b=>b[i])));
  const subject=host?(closed?closedTitle:'Karaoke encore'):'Friday night set';
  return '<article class="receipt"><div class="result-context"><img class="tinyphoto" src="'+photo+'" alt="Microphone on a karaoke stage"><div><p class="meta">'+(host?'Hosted by you':'Hosted by Jules')+'</p><div class="occasion">'+subject+'</div><p class="sub">'+(closed?'Voting ended':'2d 4h left')+'</p></div></div><div class="result-stats">'+
    (visible?'<div><div class="meta">Overall average</div><span class="score">'+roundAverage(ballots).toFixed(1)+'<small> / 5</small></span></div>':'<strong>Your ballot · Saved</strong>')+
    (visible?'<div><div class="meta">Participation</div>'+participation(count,5)+'</div>':'<strong>'+count+' of 5 voted</strong>')+'</div>'+
    (!visible?'<p class="hint">'+(state==='closed'?'Fewer than three friends voted. Group averages stay private.':'Group averages need three votes.')+'</p>':'')+
    '</article>'+
    (host?'<h3>'+(closed?'Final results':'Live results')+'</h3>'+prompts.map((q,i)=>read(q,scores[i].toFixed(1)+' / 5')).join('')+row('View ballots',count+' submitted','namedBallots','friends'):
     '<h3>Your ratings</h3>'+prompts.map((q,i)=>read(q,values[i]+' / 5')).join('')+'<p class="hint">Jules can see your name and scores.</p>'+
     (visible?'<h3 class="section section-break">Group averages</h3>'+prompts.map((q,i)=>read(q,scores[i].toFixed(1)+' / 5')).join(''):''));
};
function banner(label,art){return '<div class="bulletin destination-banner">'+sticker(art)+title(label)+'</div>';}
function glyphBanner(label,glyph){return '<div class="bulletin destination-banner"><span class="banner-glyph">'+icon(glyph)+'</span>'+title(label)+'</div>';}
const templateMedals=['gold-medal','silver-medal','bronze-medal'];
function templateHighlight(pack,position,action,detail,attrs="",ranking){
 const metadata=(ranking?[detail,questionCount(pack)]:[questionCount(pack),detail]).filter(Boolean).join(' · ');
 return '<button class="template-highlight" data-position="'+position+'" data-act="'+action+'" '+attrs+'><span class="highlight-copy">'+
   (ranking?.uses?'<small class="highlight-rank"><span class="visually-hidden">Rank '+position+', </span>'+sticker(templateMedals[position-1])+
    '<span>'+esc(ranking.uses)+'</span></small>':'')+'<strong>'+esc(pack.title)+'</strong>'+(ranking?.metadata??'<small>'+esc(metadata)+'</small>')+
   (ranking?.rateCue??'')+'</span><span class="highlight-art" aria-hidden="true">'+templateArt(pack)+'</span>'+
   (ranking?.edgeChevron?'<span class="directory-chevron">'+icon(ranking.expanded?'up':'chev')+'</span>':position?icon('chev'):'')+'</button>';
}
const directoryExamples=[
 {...directoryPack,author:'mika',art:'dice',uses:42,score:49/11,ratingCount:11,tags:['Games','Friends']},
 {...packs[1],id:'kitchen',title:'Kitchen experiment',author:'lou',uses:28,score:4.8,ratingCount:5,tags:['Cooking','Food']},
 {...packs[0],id:'karaoke',title:'Karaoke',author:'jo',uses:13,score:4.5,ratingCount:2,tags:['Friends']},
 {id:'brunch',title:'Sunday brunch',author:'nia',topic:'brunch',prompts:packs[1].prompts,uses:5,tags:['Brunch','Food']},
 {id:'impressions',title:'First impressions',topic:'friends',prompts:packs[2].prompts,uses:0,tags:['Friends']},
];
const directorySorts=['Best match','Newest','Top rated','Most used'];
const directoryMinimumRatings=[1,1.5,2,2.5,3,3.5,4,4.5,5];
const currentTemplateSort=v=>v.query.trim()?(v.searchSort??(v.query.trim().startsWith('@')?1:0)):v.tab===2?v.favouriteSort:(v.discoverSort??v.defaultDirectorySort);
const directoryFilterSummary=v=>[directorySorts[currentTemplateSort(v)],v.directoryMinRating&&v.directoryMinRating+'+ stars',...v.directoryTags].filter(Boolean).join(' · ');
const directoryFilterActive=v=>{
 const query=v.query.trim(), base=query?(query.startsWith('@')?1:0):v.tab===2?1:v.defaultDirectorySort;
 return Boolean(v.directoryMinRating)||v.directoryTags.length>0||currentTemplateSort(v)!==base;
};
const directoryTagGroups=[['Activity',['Brunch','Cooking','Food','Games']],['Company',['Friends']]];
function directoryStats(v,p){
 const mine=v.directoryRatings.get(p.id), count=(p.ratingCount??0)+Number(Boolean(mine));
 const sum=Math.round((p.score??0)*(p.ratingCount??0))+(mine??0);
 return {count,average:count?Math.round(sum*10/count)/10:0};
}
function directoryRating(v,p){
 const {count,average}=directoryStats(v,p);
 return count?icon('star')+average.toFixed(1)+'/5 · '+count+' '+(count===1?'rating':'ratings'):'No ratings yet';
}
function directoryRatingSection(v,p){
 if(p.id===v.personalTemplate?.id)return '';
 const stars=v.directoryRatings.get(p.id);
 return templateGroup('Your rating',v.directorySaves.has(p.id)?
  '<div class="scale template-rating-stars">'+[1,2,3,4,5].map(n=>button(icon('star'),'rateDirectory-'+p.id+':'+n,n<=stars?'filled':'',
   'aria-label="'+n+' out of 5" aria-pressed="'+(n===stars)+'"')).join('')+'</div>'+
  (stars?button('Remove rating','removeDirectoryRating-'+p.id,'ghost'):''):
  '<p class="sub">Save this template to leave a rating.</p>'+button('Save to phone to rate','saveDirectory-'+p.id,'secondary'));
}
function directoryPreviewActions(v,p){
 return button('Use in a round','useDirectory-'+p.id)+(v.directorySaves.has(p.id)?button('Save to phone','saveDirectory-'+p.id,'secondary'):'');
}
function galleryDirectory(v,q){
 const favourites=v.tab===2,sort=currentTemplateSort(v);
 let entries=directoryExamples.filter(p=>(!favourites||v.directoryFavourites.has(p.id))&&
  (q.startsWith('@')?p.author===q.slice(1):p.title.toLowerCase().includes(q))&&v.directoryTags.every(tag=>p.tags.includes(tag)));
 if(favourites&&v.ownFavourite&&v.personalTemplate?.title.toLowerCase().includes(q)&&
  v.directoryTags.every(tag=>v.personalTemplate.tags?.includes(tag.toLowerCase())))entries=[{...v.personalTemplate,uses:0},...entries];
 if(v.directoryMinRating)entries=entries.filter(item=>directoryStats(v,item).average>=v.directoryMinRating);
 if(sort===1)entries.reverse();
 if(sort===2)entries=entries.filter(item=>directoryStats(v,item).count)
  .sort((a,b)=>directoryStats(v,b).average-directoryStats(v,a).average);
 const favouriteLeaders=favourites&&sort===3&&!q?entries.filter(p=>p.uses>0).slice(0,3):[];
 const results=entries.map((p,i)=>{
  const position=favouriteLeaders.length?favouriteLeaders.indexOf(p):i;
  const rank=position>=0&&position<3&&(!favourites||!q)?position+1:undefined;
  const medal=rank&&sort===3&&p.uses>0&&(!favourites||favouriteLeaders.length)?rank:undefined;
  const paper=rank?' template-paper':'';
  const uses=p.uses?p.uses+' recorded '+(p.uses===1?'round':'rounds'):'No recorded rounds yet';
  const showUses=!favourites||sort===3;
  const open=v.directoryPreview===p.id, attrs='aria-expanded="'+open+'"', action='previewDirectory-'+p.id;
  const heart=favouriteButton(p.id===v.personalTemplate?.id?v.ownFavourite:v.directoryFavourites.has(p.id),
   p.id===v.personalTemplate?.id?'toggleOwnFavourite':'favouriteDirectory-'+p.id);
  const {count,average}=directoryStats(v,p);
  const metadata='<small class="directory-meta">'+(p.author?'<span class="directory-author">@'+esc(p.author)+'</span>':'')+
   '<span>'+questionCount(p)+'</span><span class="directory-rating" aria-label="'+(count?'Template rating '+average.toFixed(1)+' out of 5':'No template ratings yet')+'">'+
   (count?icon('star')+average.toFixed(1)+' ('+count+')':'Unrated')+'</span></small>';
  const rateAction=open?'':'View questions';
  const rateCue=rateAction?'<small class="directory-rate-action">'+rateAction+'</small>':'';
  const compact='<button class="directory-compact" data-act="'+action+'" '+attrs+'><span><strong>'+esc(p.title)+'</strong>'+
   metadata+(showUses?'<small>'+uses+'</small>':'')+rateCue+'</span><span class="highlight-art">'+templateArt(p)+'</span></button>';
  const chevron=rank?'':button(icon(open?'up':'chev'),action,'directory-chevron','tabindex="-1" aria-hidden="true"');
  const authorLink=p.author&&(favourites||q!=='@'+p.author)?button('More by this creator','searchDirectoryAuthor-'+esc(p.author),'ghost'):'';
  return '<article class="directory-card'+(rank?'':' plain-row')+'"><div class="template-listing'+paper+'" '+
   (rank?'data-rank="'+rank+'" ':'')+(medal?'data-medal="'+medal+'"':'')+'>'+
   (rank?templateHighlight(p,rank,action,p.author?'@'+p.author:'',attrs,{
    uses:medal?uses:undefined,metadata,
    rateCue:(showUses&&!medal?'<small>'+uses+'</small>':'')+rateCue,edgeChevron:true,expanded:open
   }):compact)+heart+chevron+'</div>'+
   (open?templateQuestions(p)+directoryPreviewActions(v,p)+directoryRatingSection(v,p)+authorLink:'')+'</article>';
 }).join('');
 return results?'<p class="section section-break">'+(favourites?(favouriteLeaders.length?'Most-used templates':'Favourited listings'):'Templates')+'</p>'+results:
  notice(favourites?'No matching favourites.':'No matching templates.')+
  (q||v.directoryTags.length||v.directoryMinRating||directoryFilterActive(v)?button('Clear search and filters','clearDirectoryFilters','secondary'):'');
}
function filterHeading(label,choices){
 return '<div class="filter-heading"><h4>'+label+'</h4><div class="mock-tags">'+choices+'</div></div>';
}
function templateSortDialog(v){
 const ratingChoice=value=>{
  const stars=Array.from({length:Math.ceil(value)},(_,i)=>i+1<=value?
   '<span class="rating-star">'+icon('star')+'</span>':
   '<span class="rating-star rating-star-half">'+icon('star')+'<span>'+icon('star')+'</span></span>').join('');
  const label=value?value+'+ stars':'Any rating';
  return button(value?stars:label,'directoryMinRating-'+value,'secondary filter-chip',
   'aria-label="'+label+'" aria-pressed="'+(value===(v.directoryMinRating??0))+'"');
 };
 const sort=currentTemplateSort(v),descriptions=['Exact title matches come first. Available only for title searches.','Shows the most recently listed templates first.',
  'Ranks rated templates by their average and number of ratings.','Counts published rounds using these exact questions when measurement is enabled.'];
 return '<div class="template-overlay"><div class="template-dialog directory-filter-dialog" role="dialog" aria-modal="true" aria-label="Filter and sort">'+
  '<header class="spaced"><h3>Filter and sort</h3>'+button('Reset','resetDirectoryFilters','ghost',directoryFilterActive(v)?'':'disabled')+'</header><div class="directory-filter-body"><h4>Sort by</h4><div class="choice-list">'+directorySorts.map((label,i)=>
   '<label class="pick"><span>'+label+(v.tab!==2&&i===v.defaultDirectorySort?' · Default':'')+
   (i===0?'<small class="sub">Available for title searches.</small>':'')+'</span><input type="radio" name="directory-sort-'+v.key+'" data-template-sort="'+i+'" '+
   (sort===i?'checked ':'')+(!i&&(!v.query.trim()||v.query.trim().startsWith('@'))?'disabled':'')+'></label>').join('')+'</div>'+
  '<p class="sub directory-sort-description">'+descriptions[sort]+'</p>'+
  (v.tab===2?'':button('Set as my default','saveDirectoryDefault','secondary',sort&&sort!==v.defaultDirectorySort?'':'disabled'))+
  '<section class="directory-tag-section">'+filterHeading('Minimum rating',ratingChoice(0))+
  '<div class="mock-tags rating-options">'+directoryMinimumRatings.map(ratingChoice).join('')+'</div></section>'+
  '<section class="directory-tag-section"><div class="spaced"><h4>Filter by tag</h4><span class="sub">'+v.directoryTags.length+' of 3 selected</span></div>'+
  directoryTagGroups.map(([group,tags])=>'<p class="sub">'+group+'</p><div class="mock-tags">'+tags.map(tag=>{
   const active=v.directoryTags.includes(tag);
   return button(icon(active?'check':tag.toLowerCase())+tag,'directoryTag-'+tag,'secondary filter-chip','aria-pressed="'+active+'"'+
    (!active&&v.directoryTags.length===3?' disabled':''));
  }).join('')+'</div>').join('')+'</section></div><div class="form-actions">'+button('Done','closeDirectorySort','secondary')+'</div></div></div>';
}
function eventRow(person,label,detail,action,when){
  return '<button class="eventrow" data-act="'+action+'">'+avatar(person)+'<span><strong>'+esc(label)+'</strong><small>'+esc(detail)+'</small>'+
    (when?'<small class="event-time">'+esc(when)+'</small>':'')+'</span>'+icon('chev')+'</button>';
}
function stepList(steps,active){
  return '<ol class="step-list">'+steps.map(({label,detail},index)=>{
    const state=index===active?'current':index<active?'complete':'waiting';
    const glyph=state==='current'?'radio-on':state==='complete'?'complete':'radio';
    return '<li class="step-'+state+'"'+(state==='current'?' aria-current="step"':'')+'>'+icon(glyph)+
      '<span>'+esc(label)+(state==='current'?'':'<span class="visually-hidden">. '+(state==='complete'?'Complete':'Waiting')+'.</span>')+
      (detail?'<small>'+esc(detail)+'</small>':'')+'</span></li>';
  }).join('')+'</ol>';
}
function invite(v){return '<article class="photo-poster"><img src="'+photo+'" alt="A microphone on the karaoke stage"><div class="poster-copy"><h3>Friday night set</h3><div class="poster-meta"><div><p class="meta">Jules invited you</p><p class="sub">3 questions · 2d 4h left</p></div>'+button('Vote now','ballot')+'</div></div></article>';}
function hostedRound(title, count, invited, time, action, score){
  const average=score==null?'No ratings yet':'Average '+score.toFixed(1)+' / 5';
  return '<article class="hosted-round"><button class="hosted-link" data-act="'+action+'" aria-label="'+esc([title,time?'Open':'Closed',count+' of '+invited+' voted',time,average].filter(Boolean).join(', '))+'"></button>'+
    '<div class="hosted-copy" aria-hidden="true"><div class="hosted-title"><strong>'+esc(title)+'</strong><span class="hosted-status'+(time?' open':'')+'">'+(time?'Open':'Closed')+'</span></div>'+
    '<small><b>'+count+'</b> of <b>'+invited+'</b> voted'+(time?' · '+esc(time):'')+'</small><strong class="hosted-average">'+average+'</strong></div>'+
    button(icon('down'),'roundOptions-'+action,'hosted-options','aria-label="Options for '+esc(title)+'"')+
    '<img class="hosted-thumbnail" src="'+photo+'" alt=""></article>';
}
const homeStatuses = ['Open','Closed','All'];
const homeSorts = [['Newest first','Oldest first','Earliest deadline'],['Newest first','Highest participation','Highest average']];
const homeDefaults = [{status:'Open',sort:0},{status:'All',sort:0,period:'',hidden:false}];
const homePeriods = ['','2026',...Array.from({length:12},(_,month)=>
  new Date(2026,month,1).toLocaleString('en',{month:'long',year:'numeric'}))];
function homeDateFilters(period){
  const chip=(label,index,selected)=>button(label,'homePeriod-'+index,'secondary filter-chip','aria-pressed="'+selected+'"');
  const year=filterHeading('Year',chip('All years',0,!period)+chip('2026','year',Boolean(period)));
  const months=filterHeading('Month',chip('All months',1,period==='2026'))+'<div class="mock-tags">'+
    homePeriods.slice(2).map((month,i)=>chip(month.slice(0,3),i+2,period===month)).join('')+'</div>';
  return '<div class="filter-break">'+year+(period?months:'')+'</div>';
}
function homeFilterSummary(v){
  const {status,sort,period,hidden}=v.homeFilters[v.homeTab];
  return [status!==homeDefaults[v.homeTab].status?(status==='All'?'Open and closed':status+' only'):'',
    sort?homeSorts[v.homeTab][sort]:'',period,hidden?'Includes hidden':''].filter(Boolean).join(' · ');
}
function homeFilterDialog(v){
  const draft=v.homeFilterDraft, title=v.homeTab?'Round filters':'Voting filters';
  return '<div class="template-overlay home-filter-overlay"><div class="template-dialog home-filter-dialog" role="dialog" aria-modal="true" aria-label="'+title+'">'+
    '<header><h3>'+title+'</h3>'+button(icon('close'),'closeHomeFilters','ghost','aria-label="Close filters"')+'</header><div class="home-filter-body">'+
    '<h4>Voting status</h4><div class="mock-tags">'+homeStatuses.map(status=>button(status,'homeStatus-'+status,
      'secondary filter-chip','aria-pressed="'+(status===draft.status)+'"')).join('')+'</div>'+
    '<h4 class="filter-break">Sort by</h4><div class="choice-list">'+homeSorts[v.homeTab].map((sort,index)=>
      '<label class="pick"><span>'+sort+'</span><input type="radio" name="home-sort-'+v.key+'" data-home-sort="'+index+'" '+(index===draft.sort?'checked':'')+'></label>').join('')+'</div>'+
    (v.homeTab?homeDateFilters(draft.period)+
      '<div class="filter-break"><label class="pick"><span>Include hidden rounds</span><input type="checkbox" data-home-hidden '+(draft.hidden?'checked':'')+'></label></div>':'')+
    '</div><div class="home-filter-actions filter-break">'+button('Reset','resetHomeFilters','ghost')+button('Apply filters','applyHomeFilters')+'</div></div></div>';
}
function homeResults(v){
  const {status,sort,period,hidden}=v.homeFilters[v.homeTab];
  const title=v.committed?.title??'Karaoke encore';
  const openAverage=v.committed?null:roundAverage(hostBallots);
  const closedAverage=roundAverage(hostBallots.slice(0,2));
  const entries=v.homeTab?[
    {title,status:'Open',period:'December 2026',participation:v.committed?0:0.6,average:openAverage,action:'hostresult',
      html:hostedRound(title,v.committed?0:3,v.committed?.to.length??5,'2d 4h left','hostresult',openAverage)},
    {title:closedTitle,status:'Closed',period:'November 2026',participation:0.4,average:closedAverage,action:'hostClosed',
      html:hostedRound(closedTitle,2,5,undefined,'hostClosed',closedAverage)},
  ]:[
    ...(!v.submitted?[{title:'Friday night set',host:'Jules',status:'Open',html:invite(v)}]:[]),
    {title:'Throwback playlist',host:'Jules',status:'Closed',html:eventRow('Jules','Throwback playlist','Hosted by Jules · Voting ended','missed')},
  ];
  const query=v.homeSearches[v.homeTab].trim().toLowerCase();
  const matches=entries.filter(entry=>(status==='All'||entry.status===status)&&
    (!v.homeTab||((!period||entry.period.endsWith(period))&&(hidden||!v.hiddenHosted.has(entry.action))))&&
    (entry.title+' '+(entry.host??'')).toLowerCase().includes(query));
  if(v.homeTab&&sort)matches.sort((a,b)=>sort===1?b.participation-a.participation:b.average-a.average);
  if(!v.homeTab&&sort===1)matches.reverse();
  if(v.homeTab&&matches.length){
    let previous;
    return matches.map(entry=>{
      const percent=Math.floor(entry.participation*10)*10;
      const average=Math.floor(entry.average*2)/2;
      const heading=sort===1?percent+'–'+(percent+9)+'%':sort===2?(average?
        average.toFixed(1)+'–'+(average+0.4).toFixed(1)+' stars':'No ratings yet'):
        homePeriods.indexOf(period)>1?'':entry.period;
      const boundary=heading===previous?'':heading?'<h3 class="section section-break">'+esc(heading)+'</h3>':'<div class="section-break"></div>';
      previous=heading;
      return boundary+entry.html;
    }).join('');
  }
  const plainInvitations=!v.homeTab&&matches.length&&(v.submitted||status==='Closed'||v.homeSearches[v.homeTab].trim());
  return (plainInvitations?'<div class="section-break"></div>':'')+matches.map(entry=>entry.html).join('') || notice(query?'No matching results.':status==='Closed'&&!v.homeTab?'No closed invitations.':'No matching rounds.')+
    (homeFilterSummary(v)?button('Clear filters','clearHomeFilters','secondary'):'');
}
function home(v){
  const title=v.committed?.title??'Karaoke encore';
  const restore=v.hiddenHosted.has(v.roundOptions);
  const label=restore?'Show round':'Hide round';
  const options=v.roundOptions?'<div class="template-overlay"><div class="template-dialog" role="dialog" aria-modal="true" aria-label="'+label+'?">'+
    '<h3>'+label+'?</h3><p class="sub">'+esc(v.roundOptions==='hostClosed'?closedTitle:title)+(restore?' will appear in My rounds again.':' will be hidden from My rounds.')+'</p>'+
    button(label,'toggleHostedRound')+button('Cancel','cancelRoundOptions','ghost')+'</div></div>':'';
  const summary=homeFilterSummary(v);
  const receipt=v.homeTab&&v.committed?notice('Round sent.')+button('View round','hostresult','secondary'):'';
  return receipt+searchControls(v.homeTab?'Search rounds':'Search invitations','homeSearch',v.homeSearches[v.homeTab],
    button(icon('settings'),'openHomeFilters','search-filter','aria-label="'+(summary?'Filters applied':'Filters')+'" aria-pressed="'+Boolean(summary)+'"'),
    summary?'<p class="search-summary">'+esc(summary)+'</p>':'')+
    '<div data-home-results>'+homeResults(v)+'</div>'+options+(v.homeFilterDraft?homeFilterDialog(v):'');
}
function notifications(v){
  return banner('Notifications','bell-sticker')+'<p class="section">Today</p>'+eventRow('Jules','Friday night set',v.submitted?'Jules · Ratings saved':'Jules invited you to vote',v.submitted?'result':'ballot','10:42 AM')+
   (v.request==='pending'?eventRow('River','Friend request','River wants to be friends','requestDetail','9:15 AM'):'')+
   '<div data-earlier>'+earlierNotifications(v)+'</div>';
}
function warningCopy(message,attributes=''){
 return '<p class="error-copy" '+attributes+'><span class="warning-badge">'+icon('warning')+'</span><span>'+esc(message)+'</span></p>';
}
function earlierNotifications(v){
 const messageId=v.key+'-earlier-error';
 if(v.earlierPage==='loaded')return '<p class="section section-break">Earlier</p>'+eventRow('Sam','Karaoke encore','Your round · A friend voted','hostresult','Nov 18');
 if(v.earlierPage==='failed')return warningCopy('Couldn’t load earlier notifications.','id="'+messageId+'"')+
   button('Try again','loadEarlier','secondary','aria-describedby="'+messageId+'"');
 return button('Load earlier notifications','loadEarlier','secondary');
}
function formField(v,label,value,key){
 const error=v.fieldErrors[key],id=v.key+'-'+key+'-error';
 const attributes=(key==='sampleCode'||key==='addressCode'||key==='downloadCode')?'inputmode="numeric" autocomplete="one-time-code" maxlength="6"':
  key==='templateDescription'?'maxlength="160"':'maxlength="120"';
 return '<label class="field">'+esc(label)+'<input data-field="'+key+'" value="'+esc(value)+'" '+attributes+
   (error?' aria-invalid="true" aria-describedby="'+id+'"':'')+'></label>'+
   (error?'<div class="field-error">'+warningCopy(error,'id="'+id+'"')+'</div>':'');
}
function showFieldErrors(v,errors){
 v.fieldErrors=errors;
 render(v);
 v.el.querySelector('[aria-invalid="true"]').focus();
 return true;
}
function voting(v,review){
  const complete=v.votes.every(x=>x!==null);
  return title(review?'Review your ratings':'Friday night set')+'<div class="hrow'+(review?'':' vote-context')+'" style="gap:10px"><img class="tinyphoto" src="'+photo+'" alt="Microphone from the round"><p class="sub">'+(review?'Friday night set · ':'')+'Hosted by Jules</p></div><div class="form-break"></div>'+
    prompts.map((q,i)=>{
      const val=v.votes[i];
      if(review)return read(q,val===null?'Unanswered':val+' / 5');
      return '<section class="ballot-row"><div class="spaced"><h3>'+q+'</h3><span class="meta">'+(val===null?'Unanswered':val+' / 5')+'</span></div><div class="scale" role="group" aria-label="'+q+'">'+[0,1,2,3,4,5].map(n=>button(n===0?'0':icon('star'),'vote-'+i+'-'+n,n===0?'zero':n<=val?'filled':'','aria-label="'+n+' out of 5 for '+q+'" aria-pressed="'+(val===n)+'"')).join('')+'</div></section>';
    }).join('')+(review?'<p><strong>Jules</strong> can see your name and scores.</p>'+button('Submit ratings','submitSample','primary',complete?'':'disabled')+button('Edit ratings','editVotes','secondary'):'<p class="hint">'+v.votes.filter(x=>x!==null).length+' of '+v.votes.length+' rated</p>'+button('Review ratings','ballotreview',complete?'primary':'secondary',complete?'':'disabled'));
}
const identityCard=() => '<div class="joinposter"><span class="word">how u liking<b>?</b></span>'+sticker('star')+'<p>Rate things and experiences with friends.</p></div>';
function groupDetail(v,editing){
  const g=v.savedGroups[v.pendingGroup];
  if(!editing)return banner(g.name,'group-sticker')+contentGroup(g.members.length+' members',items(g.members))+
    '<div class="group-detail-actions">'+button('Edit group','editGroup','secondary')+'</div>';
  return groupEditor(v,'Edit group',v.groupName ?? g.name);
}
function groupEditor(v,label,name){
 return banner(label,'group-sticker')+field('Group name',name,'groupName')+'<div class="group-editor-members">'+contentGroup('Members',
  eligiblePeople(v).map(p=>pickRow('member-'+p,p,'',v.groupEdits.has(p))).join(''))+'</div>'+
  '<div class="form-actions"><p class="hint" data-member-total>'+v.groupEdits.size+' selected</p>'+button('Save group','saveGroup','primary',name.trim()?'':'disabled')+'</div>';
}
function lookupResult(v){
 const handle=v.lookup.trim().toLowerCase().replace(/^@/,'');
 if(handle.length<3)return '<p class="sub">Enter at least 3 characters.</p>';
 if('casey'.includes(handle)){
   return items(['Casey'])+'<p class="sub">@casey</p>'+(v.sentRequest?notice('Request sent.')+button('View sent request','requests','secondary'):button('Send friend request','sendRequest'));
 }
 if('river'.includes(handle)&&v.request==='pending')return eventRow('River','River','@river · Respond to request','requestDetail');
 if('river'.includes(handle)&&v.request==='accepted')return items(['River'])+notice('Already friends.');
 return '<p class="sub">No matching accounts.</p>'+button('Clear search','clearLookup','secondary');
}
function requests(v){
 const received=v.request==='pending'?eventRow('River','River','@river · Friend request','requestDetail'):notice('No incoming requests.');
 const sent=v.sentRequest?'<p class="section'+(v.request==='pending'?' section-break':'')+'">Sent</p>'+items(['Casey'])+button('Cancel request','cancelRequest','secondary'):'';
 return '<p class="section">Received</p>'+received+sent;
}
const storageOptions=[['On this phone','On this phone'],['Private online','Private online'],['Anyone signed in with the link','Link access'],['Public in Discover','Public in Discover']];
const sampleEditTemplate={id:'personal-template',title:'Dinner with friends',prompts:['Flavor','Would order again'],
 storage:'Public in Discover',description:'Questions for a meal with friends.',tags:['food','friends']};
const templateGroup=(label,content)=>'<section class="template-form-section">'+(label?'<h3>'+label+'</h3>':'')+content+'</section>';
function loadTemplateDraft(v,original){
 v.templateName=original?.title??'';v.templateQuestions=original?[...original.prompts]:[''];v.templateDest=original?storageOptions.findIndex(([,storage])=>storage===original.storage):0;
 v.templateDescription=original?.description??'';v.templateTags=[...(original?.tags??[])];
 v.showTemplateDetails=Boolean(v.templateDescription||v.templateTags.length);v.templateTagsOpen=false;v.fieldErrors={};
}
function templateEditor(v){
 const editing=v.stack.at(-1)==='editTemplate', listed=v.templateDest===3;
 const audience=['Available on this phone only.','Only you, across your signed-in devices.','Hidden from Discover.','Anyone signed in can find and use this template.'];
 const rows=storageOptions.map(([label],i)=>'<label class="pick"><span>'+(i===0&&editing?'Save a separate phone copy':label)+'<br><small>'+audience[i]+'</small></span>'+
  '<input type="radio" name="destination-'+v.key+'" data-dest="'+i+'" '+(v.templateDest===i?'checked':'')+'></label>').join('');
 const detailFields=formField(v,'Short description'+(listed?' (required)':''),v.templateDescription,'templateDescription')+
  button(v.templateTags.length?'Edit tags':'Choose tags','editTemplateTags','secondary')+
  (v.templateTagsOpen?'<div class="mock-tags">'+['food','friends','cooking'].map(tag=>button(icon(v.templateTags.includes(tag)?'check':tag)+tag,'templateTag-'+tag,'secondary filter-chip',
   'aria-pressed="'+v.templateTags.includes(tag)+'"')).join('')+'</div>':v.templateTags.length?'<p class="sub">'+v.templateTags.map(esc).join(' · ')+'</p>':'');
 return glyphBanner(editing?'Edit template':'New template','sheets')+'<div class="template-form">'+formField(v,'Template name (required)',v.templateName,'templateName')+
  templateGroup('Questions (1–10)','<div>'+questionFields(v,'templateQ',v.templateQuestions)+button(icon('plus')+'Add a question','addTemplateQ','secondary',v.templateQuestions.length>=10?'disabled':'')+'</div>')+
  templateGroup('Who can access this template?','<div class="choice-list">'+rows+'</div>'+(editing&&v.personalTemplate.storage==='Public in Discover'?'<p class="sub">Changing the questions creates a new edition with its own ratings.</p>':''))+
  templateGroup(listed||v.showTemplateDetails?'Description and tags':'',((listed||v.showTemplateDetails)?'<div class="template-metadata">'+detailFields+'</div>':'')+
   (listed?'':button(v.showTemplateDetails?'Hide description and tags':v.templateDescription.trim()||v.templateTags.length?'Show description and tags':icon('plus')+'Add description or tags','toggleTemplateDetails',v.showTemplateDetails?'ghost':'secondary')))+
  '<div class="form-actions">'+button(icon('check')+(listed?'Publish to Discover':'Save template'),'saveTemplate')+'</div></div>';
}
function savedTemplate(v){
 const t=v.savedDirectoryCopy??v.personalTemplate;
 if(v.savedDirectoryCopy)return cover(t)+'<p class="sub">Saved copy</p>'+templateQuestions(t)+
  templateGroup('Rating','<p class="sub">Original template · '+esc(t.title)+'</p>'+
   button(icon('star')+'Rate original template','rateOriginalDirectory','secondary'))+
  button('Use in a round','useSaved');
 return cover(t)+'<div class="template-listing"><p class="sub">'+t.storage+'</p>'+
  (t.storage==='Public in Discover'?favouriteButton(Boolean(v.ownFavourite),'toggleOwnFavourite'):'')+'</div>'+templateQuestions(t)+
  button('Use in a round','useSaved')+button(icon('edit')+'Edit template','editSavedTemplate','secondary');
}
function templateOptions(v){
 const t=v.personalTemplate, confirmation=v.templateOptions==='delete';
 return '<div class="template-overlay"><div class="template-dialog" role="dialog" aria-modal="true" aria-label="Template options">'+
  '<header><h3>'+esc(confirmation?'Delete template?':t.title)+'</h3>'+
  (!confirmation&&t.storage==='Public in Discover'?favouriteButton(Boolean(v.ownFavourite),'toggleOwnFavourite'):'')+'</header>'+
  (confirmation?'<p class="sub">“'+esc(t.title)+'” · '+esc(t.storage)+'</p>'+
    (t.storage==='Public in Discover'||t.storage==='Link access'?'<p class="sub">Public links to deleted templates will stop working.</p>':'')+
    '<p class="sub">Existing rounds keep their questions.</p>':
   button(icon('edit')+'Edit template','editSavedTemplate')+
   (t.storage==='Public in Discover'||t.storage==='Link access'?button(icon('share')+'Share link','shareTemplate','secondary')+
    button(icon('hidden')+'Unpublish template','unpublishTemplate','secondary'):'')+
   (v.templateFeedback?'<p class="sub">'+esc(v.templateFeedback)+'</p>':''))+
  (confirmation?button(icon('delete')+'Delete template','deleteTemplate','secondary danger'):
   '<div class="template-dialog-danger">'+button(icon('delete')+'Delete template','confirmTemplateDelete','secondary danger')+'</div>')+
  button(confirmation?'Cancel':'Close options',confirmation?'openTemplateOptions':'closeTemplateOptions','ghost')+'</div></div>';
}
function linkLanding(isFriend){
 return identityCard()+title(isFriend?'Friend invitation':'Shared template')+notice(isFriend?'Sign in to open this friend invitation.':'Sign in to see the questions and use them in a round.')+button('Continue with email','signIn');
}
const defaultClosingMinutes=60;
const maxClosingMinutes=14*24*60;
const timerRangeMessage='Choose a timer from 1 minute to 14 days, with up to 23 hours and 59 minutes per day.';
const closingParts=minutes=>[Math.floor(minutes/1440),Math.floor(minutes%1440/60),minutes%60];
const closingDateInput=date=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
const closingShortcut=minutes=>closingDateInput(new Date(Math.ceil((Date.now()+Math.max(1,minutes*60000))/60000)*60000));
function closingTimer(v){
 if([...v.el.querySelectorAll('[data-closing-part]')].some(input=>!input.validity.valid))return NaN;
 return v.closingParts[0]*1440+v.closingParts[1]*60+Number(v.closingParts[2]);
}
function closingLabel(v){
 if(v.roundDeadline)return new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(v.roundDeadline));
 const duration=closingParts(v.roundTimer??defaultClosingMinutes);
 return duration.map((value,i)=>value?value+' '+['day','hour','minute'][i]+(value===1?'':'s'):'').filter(Boolean).join(' ')+' after publication';
}
function keepDefaultTimer(v){
 return v.closingChoice==='timer'&&!v.roundDeadline&&v.roundTimer==null&&v.closingParts.every(n=>Number(n)===0);
}
function timerHint(v){
 return keepDefaultTimer(v)?'Voting closes 1 hour after publication. Add time below to set a different timer.':'The timer starts when the round is published.';
}
function closingDialog(v){
 const date=v.closingChoice==='date';
 return '<div class="template-overlay"><div class="template-dialog" role="dialog" aria-modal="true" aria-label="Voting closes">'+
  '<header><h3>Voting closes</h3></header>'+switcher(['Timer','Date and time'],Number(date),'closingMode-')+
  (date?'<p class="sub">From now</p><div class="closing-shortcuts">'+
   [[15,'15 min'],[60,'1 hour'],[1440,'1 day'],[10080,'7 days']].map(([n,label])=>button(label,'closingShortcut-'+n,'secondary')).join('')+'</div>'+
   '<label class="field filter-break">Local date and time<input type="datetime-local" data-closing-date value="'+esc(v.closingDate)+'" min="'+closingShortcut(0)+'" required></label>':
   '<p class="sub" data-timer-hint>'+timerHint(v)+'</p><div class="closing-fields">'+
   v.closingParts.map((n,i)=>'<label class="field">'+['Days','Hours','Minutes'][i]+
    '<input type="number" min="0" max="'+[14,23,59][i]+'" step="1" value="'+esc(n)+'" data-closing-part="'+i+'"></label>').join('')+
   '</div><p class="sub">Add time</p><div class="closing-shortcuts">'+
   [[5,'5 min'],[15,'15 min'],[60,'1 hour'],[180,'3 hours']].map(([n,label])=>button('+'+label,'addClosingTime-'+n,'secondary')).join('')+'</div>')+
  '<p class="sub" data-closing-error></p><div class="form-actions">'+button(date?'Set closing time':keepDefaultTimer(v)?'Keep 1 hour':'Set timer','saveClosing')+'</div>'+button('Cancel','cancelClosing','ghost')+'</div></div>';
}
const patterns=['Photo uploads','Vote confirmations','In-app notifications','Round celebrations'];
function preference(label,detail,attrs,on){
 return '<label class="pick"><span>'+label+(detail?'<small>'+esc(detail)+'</small>':'')+'</span><input type="checkbox" role="switch" '+attrs+(on?' checked':'')+'></label>';
}
function phoneSettings(v){
 const categories=[
  ['Friend activity','New and accepted friend requests'],
  ['Round invites','Invitations and voting reminders from hosts'],
  ['Round and moderation updates','Round delivery, voting milestones, moderation decisions, and appeal results']
 ];
 return banner('Notification settings','bell-sticker')+
  '<p class="hint">The bell on Home shows friend requests, acceptances and round updates even when phone alerts are off.</p>'+
  contentGroup('This phone',preference('Phone alerts',v.alerts?'On for this account on this phone.':'Off on this phone.','data-alerts',v.alerts))+
  contentGroup('Account preferences','<p class="hint">Applies to every phone with alerts turned on.</p>'+
    categories.map(([label,detail],i)=>preference(label,detail,'data-pref="'+i+'"',v.pref[i])).join(''),true);
}
function hapticSettings(v){
 return glyphBanner('Haptic feedback','haptics')+
  preference('In-app haptics','These settings apply on this device.','data-haptics',v.haptics)+
  '<fieldset class="pattern-options" '+(v.haptics?'':'disabled')+'>'+
  contentGroup('Intensity',switcher(['Light','Medium','Strong'],v.intensity,'strength-'),true)+
  contentGroup('Haptic patterns',patterns.map((label,i)=>'<div class="pattern-row">'+
   preference(label,'','data-pattern="'+i+'"',v.patterns[i])+button('Try','previewPattern-'+i,'smallbtn','aria-label="Try '+label+'"')+'</div>').join(''),true)+
  '<div role="status" class="hint">'+(v.previewPattern!==null?patterns[v.previewPattern]+' · '+['Upload progress','One tap','Two pulses','Three pulses'][v.previewPattern]:'')+'</div></fieldset>';
}
function dataDownload(v){
 const heading=glyphBanner('Download my data','sheets');
 if(v.download==='ready')return heading+notice('Open the download link in your email.');
 if(v.download==='pending')return heading+notice('We’re preparing your download. We’ll email you and notify you here when it’s ready.')+button('Check status','checkDownload','secondary');
 return heading+'<p class="sub">Get a ZIP with selected app records and photos you uploaded.</p>'+
  (v.download==='code'?formField(v,'GDPR data download code sent to '+v.email,v.downloadCode,'downloadCode')+
   button('Confirm request','confirmDownload')+button('Resend code','requestDownload','secondary'):button('Request download','requestDownload'));
}
function galleryScreen(v,s){
 switch(s){
 case 'draft':return draft(v);
 case 'home':return home(v);
 case 'bell':return notifications(v);
 case 'ballot':return voting(v,false);
 case 'ballotreview':return voting(v,true);
 case 'result':case 'hostresult':case 'hostClosed':case 'below':case 'closed':return summaryCards(v,s==='hostresult'||s==='hostClosed',s);
 case 'missed':return title('Voting ended')+'<p class="sub">This round closed before you voted.</p>'+button('Back to Home','tab-home');
 case 'namedBallots':return title('Submitted ballots')+['Milo Park','Sam','Noor'].slice(0,v.stack.includes('hostClosed')?2:3).map((p,i)=>eventRow(p,p,'Submitted','personBallot-'+i)).join('');
 case 'individual':return title(v.selectedPerson)+'<p class="sub">'+(v.stack.includes('hostClosed')?closedTitle:'Karaoke encore')+' · Submitted ballot</p>'+prompts.map((p,i)=>read(p,v.personScores[i]+' / 5')).join('');
 case 'friends':return banner('Friends','friend-sticker')+switcher(['Your friends','Requests'],v.friendsTab,'fr-')+button('Add friends','addFriend','primary compact-create')+(v.friendsTab?requests(v):items(eligiblePeople(v)));
 case 'requestDetail':return title('Friend request')+avatar('River')+'<h3>River</h3><p class="sub">@river</p>'+button('Accept request','resolve-accept')+button('Decline request','resolve-decline','secondary');
 case 'addFriend':return banner('Add friends','friend-sticker')+searchControls('Name or username','lookup',v.lookup)+'<div data-lookup-result aria-live="polite">'+lookupResult(v)+'</div>'+
    '<div class="form-actions">'+button(icon('share')+'Share invite link','shareFriendLink','secondary')+'<div data-share-feedback role="status"></div></div>';
 case 'groups':return banner('Groups','group-sticker')+button('New group','newGroup','primary compact-create')+v.savedGroups.map((g,i)=>'<button class="groupTile" data-act="group-'+i+'"><span><strong>'+esc(g.name)+'</strong><small>'+g.members.length+' members</small></span>'+icon('chev')+'</button>').join('');
 case 'members':return groupDetail(v,false);
 case 'editGroup':return groupDetail(v,true);
 case 'newGroup':return groupEditor(v,'New group',v.groupName);
 case 'friendLink':case 'templateLink':return linkLanding(s==='friendLink');
 case 'linkSender':return title('Friend invitation')+items(['River'])+'<p class="sub">@river</p><p class="hint">You can invite each other to rate things once you’re friends.</p>'+button('Accept friend request','acceptLink')+button('Not now','tab-home','secondary');
 case 'linkAccepted':return banner('You’re friends now','friend-sticker')+notice('New invitations appear under To vote on Home.')+button('Back to Home','tab-home');
 case 'newTemplate':case 'editTemplate':return templateEditor(v);
 case 'savedTemplate':return savedTemplate(v);
 case 'sharedQuestions':{
  const p=v.sharedDirectoryTemplate??directoryExamples[0];
  return title('Shared template')+cover(p)+'<div class="spaced">'+
   (p.author?button('@'+esc(p.author),'searchDirectoryAuthor-'+esc(p.author),'ghost'):'')+
   favouriteButton(v.directoryFavourites.has(p.id),'favouriteDirectory-'+p.id)+'</div>'+
   '<p class="sub directory-rating">'+directoryRating(v,p)+'</p>'+templateQuestions(p)+directoryPreviewActions(v,p)+directoryRatingSection(v,p);
 }
 case 'pendingSend':return title('Delivery unconfirmed')+'<img class="photo" src="'+photo+'" alt="Photo from the pending round"><h3>Friday night set</h3>'+notice('We couldn’t confirm whether your round was sent.')+button('Check delivery','checkSend');
 case 'sending':return title('Sending round')+'<div class="sending-photo"><img class="photo" src="'+photo+'" alt="Round photo">'+
  '<div class="sending-ring" role="progressbar" aria-label="Round progress" aria-valuenow="65"></div></div>'+
  stepList([{label:'Prepare photo'},{label:'Upload photo',detail:'Uploading photo'},{label:'Check photo and send round'}],1);
 case 'landing':return identityCard()+title('Round invitation')+'<p class="sub">Sign in to open this invitation.</p>'+button('Continue with email','signIn');
 case 'signIn':return identityCard()+title('Sign in')+field('Email address',v.email,'sampleEmail')+'<div class="form-actions">'+button('Email me a code','requestSampleCode')+'</div>';
 case 'verifyCode':return title('Check your email')+'<p class="sub">Enter the six-digit code for '+esc(v.email)+'.</p>'+formField(v,'Verification code',v.code,'sampleCode')+'<div class="form-actions">'+button('Verify email','verifySample')+button('Use a different email','signIn','secondary')+'</div>';
 case 'setup':return title('Set up your profile')+avatar(v.name)+'<p class="hint">A profile photo is optional.</p><div class="form-break"></div>'+formField(v,'Display name',v.name,'setupName')+formField(v,'Username',v.username,'setupHandle')+'<div class="form-actions">'+button('Continue to invitation','finishSetup')+'</div>';
 case 'unavailable':return title('Round unavailable')+'<div class="error-recovery">'+
   warningCopy('Open the link with the account your friend invited, or ask them for a new invitation.')+
   button('Go to Home','tab-home','secondary')+'</div>';
 case 'settings':return glyphBanner('Settings and privacy','settings')+'<p class="sub">'+esc(v.email)+'</p>'+(v.emailChanged?notice('Email changed.'):'')+
  contentGroup('Account',row('Edit profile','','edit','person')+row('Change email','','changeEmail','mail')+
    row('Notification settings','','preferences','bell')+row('Haptic feedback','','haptics','haptics'))+
  contentGroup('Privacy and safety',row('Download my data','','download','mail')+row('Moderation decisions','Review removals and appeals','moderation','info')+
    row('Blocked accounts','','blocked','blocked'),true)+
  contentGroup('Data sharing',row('Diagnostic sharing','','diagnostics','diagnostics')+row('Product analytics','','analytics','analytics'),true)+
  contentGroup('Help and legal',['Help and support','Privacy policy','Terms of Use'].map(label=>'<div class="readrow">'+label+'</div>').join(''),true)+
  '<div class="form-actions">'+button('Sign out','sampleSignOut','secondary')+button('Delete account','deleteAccount','warnBtn','data-danger')+'</div>';
 case 'preferences':return phoneSettings(v);
 case 'download':return dataDownload(v);
 case 'haptics':return hapticSettings(v);
 case 'moderation':return glyphBanner('Moderation decisions','info')+row('Open mic night',v.appealed?'Round · Appeal awaiting review':'Round · Removed','decision','info');
 case 'decision':return glyphBanner('Open mic night','info')+
  (v.appealed?notice('Round · Appeal awaiting review'):'<h3>Round · Removed</h3><p class="sub">Personal information in the round title.</p>'+
    '<label class="field">Explanation (optional)<textarea maxlength="1000"></textarea></label>'+button('Request review','submitAppeal'));
 case 'blocked':return glyphBanner('Blocked accounts','blocked')+(v.unblocked?notice('No blocked accounts.'):eventRow('Kai','Kai','@kai · Blocked','unblockConfirm'));
 case 'unblockConfirm':return title('Unblock Kai?')+notice('Either of you can send a new friend request after unblocking.')+button('Unblock','unblockSample')+button('Keep blocked','back','secondary');
 case 'changeEmail':return glyphBanner('Change email','mail')+'<p class="sub">You’ll need access to both inboxes.</p>'+formField(v,'New email address',v.nextEmail,'nextEmail')+'<div class="form-actions">'+button('Send verification codes','changeCodes')+'</div>';
 case 'currentEmailCode':
 case 'newEmailCode':{
   const current=s==='currentEmailCode';
   return glyphBanner('Change email','mail')+stepList([{label:'Verify current email'},{label:'Verify new email'}],current?0:1)+
     '<p class="sub">Enter the code sent to '+esc(current?v.email:v.nextEmail)+'.</p>'+
     formField(v,current?'Code for current email':'Code for new email',v.addressCode,'addressCode')+
     '<div class="form-actions">'+(v.resentEmailCode?notice('A new code is on its way.'):'')+
     button('Verify email','verifyAddress')+button('Resend code','resendAddressCode','secondary')+'</div>';
 }
 case 'diagnostics':return glyphBanner('Diagnostic sharing','diagnostics')+
  preference('App diagnostics','Share technical details about session, API and photo transfer failures for up to 14 days.','data-localtoggle="0"',v.diag[0])+
  preference('Crash reports','Share the app stack, build and operating system after a crash for up to 14 days.','data-localtoggle="1"',v.diag[1]);
 case 'analytics':return glyphBanner('Product analytics','analytics')+notice(v.analytics?'On for this account.':'Off for this account.')+
  '<p class="sub">Across your phones, we measure selected actions, rounds, votes, notification delivery and opens. Using a listed template contributes to its public use count.</p>'+
  '<p class="sub">Linked events last up to 90 days. Your contribution total stays until you withdraw. Turning this off erases linked analytics across your phones.</p>'+
  '<div class="form-actions">'+button(v.analytics?'Turn off and erase analytics':'Allow analytics','toggleAnalytics','secondary')+'</div>';
 case 'deleteAccount':return glyphBanner('Delete account','delete')+notice('Deleting your account removes your profile, rounds and ratings. The app asks you to verify your identity first.')+button('Keep account','settings','secondary')+'<p class="hint">Identity verification and deletion are outside this sample.</p>';
 case 'activity':return glyphBanner('Voting history','time')+eventRow('Jules','Friday night set','Jules · Your ratings saved','result');
 default:return undefined;
 }
}
function galleryAction(v,action){
 if(action==='openClosing'||action==='cancelClosing'||action.startsWith('closingMode-')){
   if(action==='openClosing'){
     v.closingChoice=v.roundDeadline?'date':'timer';v.closingParts=closingParts(v.roundTimer??0);
     v.closingDate=v.roundDeadline??closingShortcut(defaultClosingMinutes);
   }else if(action==='cancelClosing')v.closingChoice=undefined;
   else v.closingChoice=action==='closingMode-1'?'date':'timer';
   render(v);return true;
 }
 if(action.startsWith('addClosingTime-')||action.startsWith('closingShortcut-')){
   const [kind,minutes]=action.split('-');
   if(kind==='addClosingTime'){
     const timer=closingTimer(v)+Number(minutes);
     if(!(timer<=maxClosingMinutes)){v.el.querySelector('[data-closing-error]').textContent=timerRangeMessage;return true;}
     v.closingParts=closingParts(timer);
   }else v.closingDate=closingShortcut(Number(minutes));
   render(v);return true;
 }
 if(action==='saveClosing'){
   const timer=keepDefaultTimer(v)?defaultClosingMinutes:closingTimer(v);
   const error=v.closingChoice==='date'?(!(Date.parse(v.closingDate)>Date.now())?'Choose a closing date and time in the future.':''):
    (!(timer>=1&&timer<=maxClosingMinutes)?timerRangeMessage:'');
   if(error){v.el.querySelector('[data-closing-error]').textContent=error;return true;}
   v.roundDeadline=v.closingChoice==='date'?v.closingDate:undefined;
   v.roundTimer=v.closingChoice==='timer'&&timer!==defaultClosingMinutes?timer:undefined;
   v.closingChoice=undefined;render(v);return true;
 }
 if(action==='shareFriendLink'){
   v.el.querySelector('[data-share-feedback]').textContent='On your phone, this opens the share sheet.';
   return true;
 }
 if(action==='loadEarlier'){
   v.earlierPage=v.earlierPage==='failed'?'loaded':'failed';
   const footer=v.el.querySelector('[data-earlier]');
   footer.innerHTML=earlierNotifications(v);
   footer.querySelector('button').focus();
   return true;
 }
 if(action.startsWith('vote-')){
   const [,i,n]=action.split('-');v.votes[Number(i)]=Number(n);render(v);
   v.el.querySelector('[data-act="'+action+'"]').focus({preventScroll:true});return true;
 }
 if(action.startsWith('personBallot-')){
   const i=Number(action.split('-')[1]);v.selectedPerson=['Milo Park','Sam','Noor'][i];
   v.personScores=hostBallots[i];go(v,'individual');return true;
 }
 if(action==='openHomeFilters'){
   v.homeFilterDraft={...v.homeFilters[v.homeTab]};render(v);
   v.el.querySelector('[data-act="closeHomeFilters"]').focus({preventScroll:true});return true;
 }
 if(['applyHomeFilters','closeHomeFilters','clearHomeFilters'].includes(action)){
   if(action==='applyHomeFilters')v.homeFilters[v.homeTab]=v.homeFilterDraft;
   if(action==='clearHomeFilters')v.homeFilters[v.homeTab]={...homeDefaults[v.homeTab]};
   v.homeFilterDraft=undefined;render(v);
   v.el.querySelector('[data-act="openHomeFilters"]').focus({preventScroll:true});return true;
 }
 if(action==='resetHomeFilters'||action.startsWith('homeStatus-')||action.startsWith('homePeriod-')){
   if(action==='resetHomeFilters')v.homeFilterDraft={...homeDefaults[v.homeTab]};
   if(action.startsWith('homeStatus-'))v.homeFilterDraft.status=action.slice('homeStatus-'.length);
   if(action==='homePeriod-year')v.homeFilterDraft.period||='2026';
   else if(action.startsWith('homePeriod-'))v.homeFilterDraft.period=homePeriods[Number(action.slice('homePeriod-'.length))];
   render(v);v.el.querySelector('[data-act="'+action+'"]').focus({preventScroll:true});return true;
 }
 if(action.startsWith('roundOptions-')){v.roundOptions=action.slice('roundOptions-'.length);render(v);return true;}
 if(action==='toggleHostedRound'||action==='cancelRoundOptions'){
   if(action==='toggleHostedRound'&&!v.hiddenHosted.delete(v.roundOptions))v.hiddenHosted.add(v.roundOptions);
   v.roundOptions=undefined;render(v);return true;
 }
 if(action==='editVotes'){if(v.stack.at(-2)==='ballot')handle(v,'back');else go(v,'ballot');return true;}
 if(action==='submitSample'){
   if(v.votes.includes(null))return true;
   v.submitted=v.votes.slice();v.count=2;v.stack=['home','result'];render(v,true);return true;
 }
 if(action==='result'&&v.submitted&&v.count<3){go(v,'below');return true;}
 if(action==='signIn'){
   const entry=v.stack.at(-1);
   if(['friendLink','templateLink','landing'].includes(entry))v.returnTo=entry;
   go(v,'signIn');return true;
 }
 if(action==='acceptLink'){v.request='accepted';v.stack=['linkAccepted'];render(v,true);return true;}
 if(action==='newGroup'){v.groupName='';v.groupEdits=new Set();go(v,'newGroup');return true;}
 if(action==='newTemplate'){
   loadTemplateDraft(v);go(v,'newTemplate');return true;
 }
 if(action==='editSavedTemplate'){v.templateOptions=false;loadTemplateDraft(v,v.personalTemplate);go(v,'editTemplate');return true;}
 if(action==='openTemplateOptions'||action==='closeTemplateOptions'){v.templateOptions=action==='openTemplateOptions';v.templateFeedback='';render(v);return true;}
 if(action==='shareTemplate'){v.templateFeedback='Opens the system share sheet.';render(v);return true;}
 if(action==='unpublishTemplate'){
   v.personalTemplate={...v.personalTemplate,storage:'Private online'};v.ownFavourite=false;
   v.templateFeedback='Template is private online.';render(v);return true;
 }
 if(action==='confirmTemplateDelete'){v.templateOptions='delete';render(v);return true;}
 if(action==='deleteTemplate'){v.templateOptions=false;v.personalTemplate=null;v.ownFavourite=false;render(v);return true;}
 if(action==='toggleOwnFavourite'){v.ownFavourite=!v.ownFavourite;render(v);return true;}
 if(action==='toggleTemplateDetails'){v.showTemplateDetails=!v.showTemplateDetails;render(v);return true;}
 if(action==='editTemplateTags'){v.templateTagsOpen=!v.templateTagsOpen;render(v);return true;}
 if(action.startsWith('templateTag-')){
   const tag=action.slice('templateTag-'.length);
   v.templateTags=v.templateTags.includes(tag)?v.templateTags.filter(id=>id!==tag):[...v.templateTags,tag];
   render(v);return true;
 }
 if(action==='addTemplateQ'){
   if(v.templateQuestions.length<10)v.templateQuestions.push('');
   render(v);v.el.querySelector('[data-field="templateQ-'+(v.templateQuestions.length-1)+'"]').focus();return true;
 }
 if(action==='saveTemplate'){
   const name=v.templateName.trim(), questions=v.templateQuestions.map(q=>q.trim());
   const errors={};
   if(!name)errors.templateName='Give your template a name.';
   if(!questions.length){v.templateQuestions=[''];errors['templateQ-0']='Enter a question.';}
   questions.forEach((q,i)=>{if(!q)errors['templateQ-'+i]='Enter a question.';});
   if(v.templateDest===3&&!v.templateDescription.trim())errors.templateDescription='Describe this template to publish it.';
   if(Object.keys(errors).length)return showFieldErrors(v,errors);
   v.personalTemplate={id:'personal-template',title:name,prompts:questions,storage:storageOptions[v.templateDest][1],
     description:v.templateDescription.trim(),tags:[...v.templateTags]};
   v.justSavedTemplate=true;v.savedDirectoryCopy=undefined;v.tab=0;v.query='';v.stack=[...v.stack.slice(0,v.stack.lastIndexOf('templates')+1)];
   go(v,'savedTemplate');return true;
 }
 if(action==='openSavedTemplate'){v.justSavedTemplate=false;v.savedDirectoryCopy=undefined;go(v,'savedTemplate');return true;}
 if(action.startsWith('openDirectoryCopy-')){
   v.savedDirectoryCopy=directoryExamples.find(p=>p.id===action.slice('openDirectoryCopy-'.length));
   go(v,'savedTemplate');return true;
 }
 if(action==='rateOriginalDirectory'){
   v.sharedDirectoryTemplate=v.savedDirectoryCopy;go(v,'sharedQuestions');return true;
 }
 if(action.startsWith('saveDirectory-')||action.startsWith('rateDirectory-')||action.startsWith('removeDirectoryRating-')){
   const [operation,target]=action.split(/-(.+)/);
   const [id,score]=target.split(':');
   let confirmation;
   if(operation==='saveDirectory')v.directorySaves.add(id);
   else if(operation==='rateDirectory'&&v.directorySaves.has(id)){
     v.directoryRatings.set(id,Number(score));confirmation='Rating submitted.';
   }else if(operation==='removeDirectoryRating'&&v.directoryRatings.delete(id)){
     confirmation='Rating removed.';
   }
   const top=v.el.querySelector('.scroll').scrollTop;
   render(v);v.el.querySelector('.scroll').scrollTop=top;
   if(confirmation){
     const banner=document.createElement('div');
     banner.className='template-rating-notice';banner.role='status';
     banner.append(confirmation);
     v.el.append(banner);
     setTimeout(()=>banner.remove(),3600);
   }
   return true;
 }
 if(action==='openDirectorySort'||action==='closeDirectorySort'){v.templateSortOpen=action==='openDirectorySort';render(v);return true;}
 if(action==='saveDirectoryDefault'){v.defaultDirectorySort=currentTemplateSort(v);v.discoverSort=undefined;render(v);return true;}
 if(action.startsWith('directoryMinRating-')){
   v.directoryMinRating=Number(action.slice('directoryMinRating-'.length))||undefined;
   v.directoryPreview=null;render(v);
   v.el.querySelector('[data-act="'+action+'"]')?.focus();return true;
 }
 if(action==='clearDirectoryFilters'||action==='resetDirectoryFilters'){
   if(action==='clearDirectoryFilters')v.query='';
   v.directoryTags=[];v.directoryMinRating=undefined;v.directoryPreview=null;
   v.discoverSort=undefined;v.favouriteSort=1;v.searchSort=undefined;render(v);return true;
 }
 if(action.startsWith('directoryTag-')){
   const tag=action.slice('directoryTag-'.length);
   v.directoryTags=v.directoryTags.includes(tag)?v.directoryTags.filter(value=>value!==tag):[...v.directoryTags,tag];
   render(v);return true;
 }
 if(action.startsWith('favouriteDirectory-')){
   const id=action.slice('favouriteDirectory-'.length);
   if(v.directoryFavourites.has(id))v.directoryFavourites.delete(id);else v.directoryFavourites.add(id);
   render(v);return true;
 }
 if(action.startsWith('previewDirectory-')){
   const id=action.slice('previewDirectory-'.length);
   v.directoryPreview=v.directoryPreview===id?null:id;render(v);return true;
 }
 if(action.startsWith('searchDirectoryAuthor-')){
   v.tab=1;v.directoryTags=[];v.directoryMinRating=undefined;
   v.query='@'+action.slice('searchDirectoryAuthor-'.length);
   v.searchSort=undefined;v.directoryPreview=null;go(v,'templates');return true;
 }
 if(action.startsWith('useDirectory-')){
   const id=action.slice('useDirectory-'.length);
   importPrompts(v,directoryExamples.find(p=>p.id===id)??v.personalTemplate);return true;
 }
 if(action==='useSaved'){importPrompts(v,v.savedDirectoryCopy??v.personalTemplate);return true;}
 if(action==='editGroup'){
   const g=v.savedGroups[v.pendingGroup];v.groupName=g.name;v.groupEdits=new Set(g.members);go(v,'editGroup');return true;
 }
 if(action==='saveGroup'){
   const name=(v.groupName||'').trim();if(!name)return true;
   if(v.stack.at(-1)==='newGroup')v.pendingGroup=v.savedGroups.length;
   v.savedGroups[v.pendingGroup]={name,members:[...v.groupEdits]};
   if(v.stack.at(-2)==='members')handle(v,'back');else {v.stack=['profile','groups','members'];render(v,true);}return true;
 }
 if(action==='sendRequest'||action==='cancelRequest'){v.sentRequest=action==='sendRequest';render(v,true);return true;}
 if(action==='clearLookup'||action==='clearLibrarySearch'){
   const lookup=action==='clearLookup';
   if(lookup)v.lookup='';else v.query='';
   render(v);v.el.querySelector('[data-field="'+(lookup?'lookup':'library')+'"]').focus({preventScroll:true});return true;
 }
 if(action==='resolve-accept'||action==='resolve-decline'){v.request=action==='resolve-accept'?'accepted':'declined';v.friendsTab=action==='resolve-accept'?0:1;v.stack=['profile','friends'];render(v,true);return true;}
 if(action==='checkSend'){v.committed={title:'Friday night set',to:['Jules','Sam']};v.stack=['sent'];render(v,true);return true;}
 if(action==='requestSampleCode'){
   const field=v.el.querySelector('input');field.type='email';field.required=true;
   if(!field.reportValidity())return true;
   v.code='';delete v.fieldErrors.sampleCode;go(v,'verifyCode');return true;
 }
 if(action==='changeEmail'){
   v.emailChanged=false;v.fieldErrors={};go(v,'changeEmail');return true;
 }
 if(action==='changeCodes'){
   const email=v.nextEmail.trim();
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.toLowerCase()===v.email.toLowerCase()){
     return showFieldErrors(v,{nextEmail:'Enter a different, valid email address.'});
   }
   v.nextEmail=email;v.addressCode='';v.resentEmailCode=false;v.fieldErrors={};go(v,'currentEmailCode');return true;
 }
 if(action==='resendAddressCode'){
   v.addressCode='';v.fieldErrors={};v.resentEmailCode=true;render(v);
   v.el.querySelector('[data-field="addressCode"]').focus();return true;
 }
 if(action==='verifyAddress'){
   if(v.addressCode!=='246810')return showFieldErrors(v,{addressCode:'That code didn’t verify this address. Check it or request another code.'});
   v.addressCode='';v.resentEmailCode=false;v.fieldErrors={};
   if(v.stack.at(-1)==='currentEmailCode'){v.stack[v.stack.length-1]='newEmailCode';render(v,true);}
   else{v.email=v.nextEmail;v.emailChanged=true;v.stack=v.stack.slice(0,v.stack.lastIndexOf('settings')+1);go(v,'settings');}
   return true;
 }
 if(action==='verifySample'){
   if(v.code!=='246810')return showFieldErrors(v,{sampleCode:'That code didn’t work. Enter the six-digit code from your latest email.'});
   go(v,'setup');return true;
 }
 if(action==='finishSetup'){
   const name=v.name.trim(),handleValue=v.username.trim().replace(/^@/,'');
   const errors={};
   if(!name)errors.setupName='Enter your display name.';
   if(!/^\w{3,24}$/.test(handleValue))errors.setupHandle='Use 3–24 letters, numbers or underscores.';
   if(Object.keys(errors).length)return showFieldErrors(v,errors);
   v.name=name;v.username=handleValue;v.stack=v.returnTo==='friendLink'?['linkSender']:v.returnTo==='templateLink'?['sharedQuestions']:['home','ballot'];render(v,true);return true;
 }
 if(action==='unblockSample'){v.unblocked=true;v.stack=['settings','blocked'];render(v,true);return true;}
 if(action==='sampleSignOut'){v.stack=['landing'];v.returnTo='landing';render(v,true);return true;}
 if(action==='submitAppeal'){v.appealed=true;render(v,true);return true;}
 if(action==='requestDownload'){v.download='code';v.downloadCode='';delete v.fieldErrors.downloadCode;render(v,true);return true;}
 if(action==='confirmDownload'){
   if(v.downloadCode!=='246810')return showFieldErrors(v,{downloadCode:'Check the six-digit code and try again.'});
   v.download='pending';render(v,true);return true;
 }
 if(action==='checkDownload'){v.download='ready';render(v,true);return true;}
 if(action.startsWith('strength-')||action.startsWith('previewPattern-')){
   const index=Number(action.split('-')[1]);
   if(action.startsWith('strength-'))v.intensity=index;
   v.previewPattern=action.startsWith('previewPattern-')?index:null;
   render(v);v.el.querySelector('[data-act="'+action+'"]').focus();return true;
 }
 if(action==='toggleAnalytics'){v.analytics=!v.analytics;render(v,true);return true;}
 return false;
}
function galleryInput(v,target){
 const {field,pick,localtoggle}=target.dataset;
 if(field==='homeSearch'){
   v.homeSearches[v.homeTab]=target.value;
   v.el.querySelector('[data-home-results]').innerHTML=homeResults(v);
   return true;
 }
 if(target.dataset.homeSort!==undefined){v.homeFilterDraft.sort=Number(target.dataset.homeSort);return true;}
 if(target.dataset.homeHidden!==undefined){v.homeFilterDraft.hidden=target.checked;return true;}
 if(target.dataset.closingPart!==undefined){v.closingParts[Number(target.dataset.closingPart)]=target.value;
   const submit=v.el.querySelector('[data-act="saveClosing"]');
   const hint=v.el.querySelector('[data-timer-hint]');
   if(hint)hint.textContent=timerHint(v);
   if(submit)submit.textContent=keepDefaultTimer(v)?'Keep 1 hour':'Set timer';
   return true;}
 if(target.dataset.closingDate!==undefined){v.closingDate=target.value;return true;}
 if(field && v.fieldErrors[field]){
   delete v.fieldErrors[field];
   document.getElementById(target.getAttribute('aria-describedby')).remove();
   target.removeAttribute('aria-invalid');
   target.removeAttribute('aria-describedby');
 }
 if(pick?.startsWith('member-')){const name=pick.slice(7);if(target.checked)v.groupEdits.add(name);else v.groupEdits.delete(name);v.el.querySelector('[data-member-total]').textContent=v.groupEdits.size+' selected';return true;}
 if(target.dataset.dest!==undefined){
   if(v.templateDest===3&&(v.templateDescription.trim()||v.templateTags.length))v.showTemplateDetails=true;
   v.templateDest=Number(target.dataset.dest);render(v);return true;
 }
 if(target.dataset.templateSort!==undefined){
   const sort=Number(target.dataset.templateSort);
   if(v.query.trim())v.searchSort=sort;
   else if(v.tab===2)v.favouriteSort=sort;
   else v.discoverSort=sort;
   render(v);return true;
 }
 if(target.hasAttribute('data-alerts')){v.alerts=target.checked;render(v);v.el.querySelector('[data-alerts]').focus();return true;}
 if(target.hasAttribute('data-haptics')){v.haptics=target.checked;v.previewPattern=null;render(v);v.el.querySelector('[data-haptics]').focus();return true;}
 if(target.dataset.pattern!==undefined){v.patterns[Number(target.dataset.pattern)]=target.checked;return true;}
 if(localtoggle!==undefined){v.diag[Number(localtoggle)]=target.checked;return true;}
 const fieldKeys={downloadCode:'downloadCode',lookup:'lookup',groupName:'groupName',sampleEmail:'email',sampleCode:'code',setupName:'name',setupHandle:'username',nextEmail:'nextEmail',addressCode:'addressCode',templateName:'templateName',templateDescription:'templateDescription'};
 if(fieldKeys[field]){
   v[fieldKeys[field]]=target.value;
   if(field==='lookup')v.el.querySelector('[data-lookup-result]').innerHTML=lookupResult(v);
   if(field==='groupName')v.el.querySelector('[data-act="saveGroup"]').disabled=!target.value.trim();
   return true;
 }
 return false;
}
function setScreen(index,key){
 const v=views[index], demo=journeys[journeyIndex];
 Object.assign(v,make(v.el.id,key),{
   gallery:true,votes:key==='ballotreview'?[0,5,4]:[null,null,null],submitted:null,
   alerts:false,pref:[true,true,true],haptics:true,intensity:1,patterns:patterns.map(()=>true),previewPattern:null,
   appealed:false,download:'idle',downloadCode:'',
   lookup:'',sentRequest:false,fieldErrors:{},earlierPage:'idle',unblocked:false,analytics:false,email:'milo@example.test',code:'',name:'Milo Park',username:'milopark',
   nextEmail:'milo.new@example.test',addressCode:'',emailChanged:false,resentEmailCode:false,diag:[false,false],savedGroups:groups.map(g=>({name:g.name,members:[...g.members]})),
   returnTo:key==='friendLink'||key==='templateLink'?key:'landing',personalTemplate:null,justSavedTemplate:false,
   templateName:'Coffee run',templateQuestions:['Flavor','Would order again'],templateDest:0,templateDescription:'',templateTags:[],
   templateTagsOpen:false,showTemplateDetails:false,ownFavourite:false,templateOptions:false,templateFeedback:'',
   directoryFavourites:new Set(),directoryPreview:null,directoryTags:[],defaultDirectorySort:3,discoverSort:undefined,
   directorySaves:new Set(),directoryRatings:new Map(),savedDirectoryCopy:undefined,sharedDirectoryTemplate:undefined,
   favouriteSort:1,searchSort:undefined,templateSortOpen:false,
   homeFilters:homeDefaults.map(filters=>({...filters})),homeSearches:['',''],homeFilterDraft:undefined,
   roundTimer:undefined,roundDeadline:undefined,closingChoice:undefined,hiddenHosted:new Set(),roundOptions:undefined,
   groupName:key==='newGroup'?'':groups[0].name,groupEdits:new Set(key==='newGroup'?[]:groups[0].members),draftPrompts:['Overall'],untouchedStarter:true,photoCollapsed:true,
   committed:key==='sent'?{title:'Friday night set',to:['Jules','Sam']}:null
 });
 if(key==='templates')v.personalTemplate=sampleEditTemplate;
 if(key==='editTemplate'){v.personalTemplate=sampleEditTemplate;loadTemplateDraft(v,v.personalTemplate);}
 if(key==='templateOptions'){v.personalTemplate=sampleEditTemplate;v.templateOptions=true;}
 if(key==='discover')v.tab=1;
 if(key==='hostresult'||key==='hostClosed')v.homeTab=1;
 // Give every starting screen a way back into its app flow.
 const parents={bell:'home',result:'activity',hostresult:'home',hostClosed:'home',below:'activity',closed:'activity',missed:'home',
   ballot:'home',ballotreview:'ballot',draft:'home',preview:'templates',audience:'draft',sending:'audience',friends:'profile',groups:'profile',
   members:'groups',newGroup:'groups',newTemplate:'templates',editTemplate:'templates',editGroup:'members',addFriend:'friends',settings:'profile',preferences:'settings',diagnostics:'settings',
   download:'settings',haptics:'settings',analytics:'settings',moderation:'settings',changeEmail:'settings',blocked:'settings',deleteAccount:'settings',templates:'profile',activity:'profile',edit:'profile',
   verifyCode:'signIn',setup:'verifyCode',signIn:'landing'};
 const start=['templateOptions','discover'].includes(key)?'templates':key;
 const stack=[start];let parent=parents[start];while(parent){stack.unshift(parent);parent=parents[parent];}v.stack=stack;
 queries[index].value=key;notes[index].textContent=demo.screens.find(([id])=>id===key)[2];render(v);
}
function applyAppearance(next){
 mode=next;
 themeButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
 views.forEach((v,i)=>{
   const color=mode==='mixed'?(i===1?'dark':'light'):mode;
   v.el.dataset.appearance=color;queries[i].parentElement.dataset.appearance=color==='light'?'Light':'Dark';
 });
}
function openJourney(index){
 journeyIndex=index;
 const journey=journeys[index];
 document.getElementById('journeys').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
 queries.forEach((select,i)=>{
   select.replaceChildren(...journey.screens.map(([id,name])=>new Option(name,id)));
   setScreen(i,journey.start[i]);
 });
 applyAppearance(mode);
}
journeys.forEach((j,i)=>{
 const b=document.createElement('button');b.textContent=j.name;b.onclick=()=>openJourney(i);
 document.getElementById('journeys').append(b);
});
queries.forEach((s,i)=>s.onchange=()=>setScreen(i,s.value));
themeButtons.forEach(b=>b.onclick=()=>applyAppearance(b.dataset.mode));
function openLinkedScreen(){
 const key=location.hash.slice(1);
 const index=journeys.findIndex(journey=>journey.screens.some(([id])=>id===key));
 openJourney(Math.max(0,index));
 if(index!==-1)setScreen(0,key);
}
window.addEventListener('hashchange',openLinkedScreen);
openLinkedScreen();
