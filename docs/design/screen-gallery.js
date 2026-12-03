const journeys = [
  {name:'Rounds', start:['home','bell','result'], screens:[
    ['home','Home','The bell stays at the top right in both Home views. Open it to find Jules’s invite.'],
    ['bell','Notifications','Open an invite or friend request. To try a failed page, load earlier notifications, then retry.'],
    ['result','Saved round','Read the average and say how many people voted, then find the score you personally gave.'],
    ['ballot','Vote','Try a zero and leave another question unanswered. Review becomes available after every answer.'],
    ['ballotreview','Review ratings','Check what the host can see, then edit or submit the sample ballot.'],
    ['hostresult','Host results','Open a named ballot from a host’s result.'],
    ['below','Two ballots','A voter can read their own scores while the group average is still private.'],
    ['closed','Closed below threshold','Closing the round below three ballots keeps the group average private.'],
    ['missed','Voting ended','An invited friend who missed the vote gets a clear ending.']]},
  {name:'Create & send',start:['draft','audience','pendingSend'],screens:[
    ['draft','New round','Edit a prepared photo round, borrow questions or write your own.'],
    ['preview','Template preview','Read the prompts in order and return to an editable draft.'],
    ['audience','Private audience','Select a saved group and one of its members. Count the unique friends before sending.'],
    ['pendingSend','Uncertain send','Check the existing attempt to recover its confirmed result.'],
    ['sent','Round sent','The confirmation names the invited people. Reopen the round from My rounds.']]},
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
  {name:'Account & privacy',start:['settings','preferences','blocked'],screens:[
    ['settings','Settings and privacy','Identity, notifications and safety each have a named destination.'],
    ['preferences','Notification settings','The device’s push status and the account’s category switches have separate sections.'],
    ['blocked','Blocked accounts','Review an unblock action. The account will need a new friend request.'],
    ['changeEmail','Change email','Verify the current address, then the new one. Use the sample code 246810 for each step.'],
    ['diagnostics','Diagnostic sharing','Technical diagnostics and crash reports are independent choices.'],
    ['deleteAccount','Delete account','Review the consequence and leave through Keep account.']]},
  {name:'Profile & templates',start:['profile','templates','activity'],screens:[
    ['profile','Profile','Find a vote you cast or reopen a set of prompts.'],
    ['templates','Templates','Use an illustrated starter, preview a directory listing or create a question set.'],
    ['activity','Your activity','Open your private saved ballot, then return to the history list.'],
    ['newTemplate','New template','Name your question set, edit its prompts and choose where to save it.'],
    ['edit','Edit profile','Update a display name or @username and return to the personal card.']]}
];
const galleryAccents = {
  home: 'home',
  friends: 'rose', addFriend: 'rose-detail', requestDetail: 'rose-detail', linkSender: 'rose-detail', linkAccepted: 'rose-detail',
  groups: 'lavender', activity: 'lavender', settings: 'lavender',
  members: 'lavender-detail', newGroup: 'lavender-detail', editGroup: 'lavender-detail', verifyCode: 'lavender-detail',
  changeEmail: 'lavender-detail', currentEmailCode: 'lavender-detail', newEmailCode: 'lavender-detail',
  diagnostics: 'lavender-detail', blocked: 'lavender-detail', unblockConfirm: 'lavender-detail', analytics: 'lavender-detail',
  deleteAccount: 'lavender-detail', setup: 'profile-detail', edit: 'profile-detail',
  bell: 'mint', preferences: 'mint-detail',
  templates: 'sky', newTemplate: 'sky-detail', preview: 'sky-detail', savedTemplate: 'sky-detail', sharedQuestions: 'sky-detail',
  draft: 'coral', sent: 'coral',
  audience: 'coral-detail', pendingSend: 'coral-detail', ballot: 'coral-detail', ballotreview: 'coral-detail',
  result: 'coral-detail', hostresult: 'coral-detail', below: 'coral-detail', closed: 'coral-detail', missed: 'coral-detail',
  unavailable: 'coral-detail', namedBallots: 'coral-detail', individual: 'coral-detail',
};
const queries = Array.from(document.querySelectorAll('.lanehead select'));
const notes = Array.from(document.querySelectorAll('.lane .cap'));
const themeButtons = Array.from(document.querySelectorAll('[data-mode]'));
let journeyIndex = 0;
let mode = 'mixed';
const prompts = packs[0].prompts;
const summaryCards = (v, host, state) => {
  if(host && v.committed) return result(v,true);
  const count = state === 'closed' || state === 'below' ? 2 : v.count;
  const visible = host || count >= 3;
  const values = v.submitted || [4,5,4];
  const scores = [4.0,4.7,4.0];
  const subject = host ? 'Karaoke encore' : 'Friday night set';
  return '<article class="receipt"><div class="result-photo"><img class="photo" src="'+photo+'" alt="Microphone on a karaoke stage">'+sticker('tape')+'</div><p class="meta">'+(host?'Hosted by you':'Hosted by Jules')+'</p><div class="occasion">'+subject+'</div><p class="sub">'+(state==='closed'?'Voting ended':'Closes Friday at 10 pm')+'</p><div class="result-stats">'+
    (visible?'<div><div class="meta">Overall average</div><span class="score">4.2<small> / 5</small></span></div>':'<div><div class="meta">Your ballot</div><strong>Saved</strong></div>')+
    '<div><div class="meta">Participation</div>'+participation(count,5)+
    (!visible?'<p class="hint">'+(state==='closed'?'Fewer than three friends voted. Group averages stay private.':'Group averages need three votes.')+'</p>':'')+
    '</div></div></article>'+
    (host?'<h3>Live results</h3>'+prompts.map((q,i)=>read(q,scores[i].toFixed(1)+' / 5')).join('')+row('View ballots','3 submitted','namedBallots','friends'):
     '<h3>Your ratings</h3>'+prompts.map((q,i)=>read(q,values[i]+' / 5')).join('')+'<p class="hint">Jules can see your name and scores.</p>'+
     (visible?'<p class="section">Group averages</p>'+prompts.map((q,i)=>read(q,scores[i].toFixed(1)+' / 5')).join(''):''));
};
function banner(label,art){return '<div class="bulletin destination-banner">'+sticker(art)+title(label)+'</div>';}
function glyphBanner(label,glyph){return '<div class="bulletin destination-banner"><span class="banner-glyph">'+icon(glyph)+'</span>'+title(label)+'</div>';}
function templateHighlight(pack,position,action,detail,attrs=""){
 const metadata=[questionCount(pack),detail].filter(Boolean).join(' · ');
 return '<button class="template-highlight" data-position="'+position+'" data-act="'+action+'" '+attrs+'><span class="highlight-copy"><strong>'+
   esc(pack.title)+'</strong><small>'+esc(metadata)+'</small></span><span class="highlight-art" aria-hidden="true">'+
   templateArt(pack)+'</span>'+icon('chev')+'</button>';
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
function invite(v){return '<article class="photo-poster"><img src="'+photo+'" alt="A microphone on the karaoke stage">'+sticker('tape')+'<div class="poster-copy"><p class="meta">Jules invited you</p><h3>Friday night set</h3><p class="sub">3 questions · Closes Friday at 10 pm</p>'+button('Vote now','ballot')+'</div></article>';}
function home(v){
  const hosted=v.committed?row(v.committed.title,'No ratings yet · 0 of '+v.committed.to.length+' voted','hostresult','time'):row('Karaoke encore','3 of 5 invited friends voted','hostresult','time');
  return switcher(['To vote','My rounds'],v.homeTab,'hm-')+(v.homeTab?hosted:v.submitted?notice('You’re all caught up. Find your saved ratings in Profile → Your activity.'):invite(v));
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
 if(v.earlierPage==='loaded')return '<p class="section">Earlier</p>'+eventRow('Sam','Karaoke encore','Your round · A friend voted','hostresult','Nov 18');
 if(v.earlierPage==='failed')return warningCopy('Couldn’t load earlier notifications.','id="'+messageId+'"')+
   button('Try again','loadEarlier','secondary','aria-describedby="'+messageId+'"');
 return button('Load earlier notifications','loadEarlier','secondary');
}
function formField(v,label,value,key){
 const error=v.fieldErrors[key],id=v.key+'-'+key+'-error';
 const attributes=(key==='sampleCode'||key==='addressCode')?'inputmode="numeric" autocomplete="one-time-code" maxlength="6"':'maxlength="120"';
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
  return title(review?'Review your ratings':'Friday night set')+'<div class="hrow" style="gap:10px"><img class="tinyphoto" src="'+photo+'" alt="Microphone from the round"><p class="sub">'+(review?'Friday night set · ':'')+'Hosted by Jules</p></div>'+
    prompts.map((q,i)=>{
      const val=v.votes[i];
      if(review)return read(q,val===null?'Unanswered':val+' / 5');
      return '<section class="ballot-row"><div class="spaced"><h3>'+q+'</h3><span class="meta">'+(val===null?'Unanswered':'')+'</span></div><div class="scale" role="group" aria-label="'+q+'">'+[0,1,2,3,4,5].map(n=>button(n===0?'0':icon('star'),'vote-'+i+'-'+n,n===0?'zero':n<=val?'filled':'','aria-label="'+n+' out of 5 for '+q+'" aria-pressed="'+(val===n)+'"')).join('')+'</div></section>';
    }).join('')+(review?notice('Jules can see your name and scores.')+button('Submit ratings','submitSample','primary',complete?'':'disabled')+button('Edit ratings','editVotes','secondary'):button('Review ratings','ballotreview','primary',complete?'':'disabled'));
}
const identityCard=() => '<div class="joinposter"><span class="word">how u liking<b>?</b></span>'+sticker('star')+'<p>Rate things and experiences with friends.</p></div>';
function groupDetail(v,editing){
  const g=v.savedGroups[v.pendingGroup];
  if(!editing)return banner(g.name,'group-sticker')+'<p class="sub">'+g.members.length+' members</p>'+items(g.members)+button('Edit group','editGroup','secondary');
  return banner('Edit group','group-sticker')+field('Group name',v.groupName ?? g.name,'groupName')+'<p class="section">Members</p>'+eligiblePeople(v).map(p=>pickRow('member-'+p,p,'',v.groupEdits.has(p))).join('')+button('Save group','saveGroup');
}
function lookupResult(v){
 if(!v.lookupDone)return '';
 const handle=v.lookup.trim().toLowerCase().replace(/^@/,'');
 if(handle==='casey'){
   return items(['Casey'])+'<p class="sub">@casey</p>'+(v.sentRequest?notice('Request sent.')+button('View sent request','requests','secondary'):button('Send friend request','sendRequest'));
 }
 if(handle==='river'&&v.request==='pending')return eventRow('River','River','@river · Respond to request','requestDetail');
 if(handle==='river'&&v.request==='accepted')return items(['River'])+notice('Already friends.');
 return notice('No account found. Check the exact username.');
}
function requests(v){
 const received=v.request==='pending'?eventRow('River','River','@river · Friend request','requestDetail'):notice('No incoming requests.');
 const sent=v.sentRequest?'<p class="section">Sent</p>'+items(['Casey'])+button('Cancel request','cancelRequest','secondary'):'';
 return '<p class="section">Received</p>'+received+sent;
}
const storageOptions=[['On this phone','On this phone'],['Private online','Private online'],['Anyone signed in with the link','Link access'],['Public directory','Listed publicly']];
function templateEditor(v){
 const questions=v.templateQuestions.map((q,i)=>formField(v,'Question '+(i+1),q,'templateQ-'+i)).join('');
 return glyphBanner('New template','sheets')+formField(v,'Name',v.templateName,'templateName')+questions+button('Add a question','addTemplateQ','secondary',v.templateQuestions.length>=10?'disabled':'')+
  '<p class="section">Save template</p>'+storageOptions.map(([label],i)=>'<label class="pick">'+label+'<input type="radio" name="destination-'+v.key+'" data-dest="'+i+'" '+(v.templateDest===i?'checked':'')+'></label>').join('')+
  button('Save template','saveTemplate');
}
function savedTemplate(v){
 const t=v.personalTemplate;
 return (v.justSavedTemplate?notice('Template saved.'):'')+cover(t)+'<p class="sub">'+t.storage+'</p>'+templateQuestions(t)+button('Use '+questionCount(t),'useSaved');
}
function linkLanding(isFriend){
 return identityCard()+title(isFriend?'Friend invitation':'Shared template')+notice(isFriend?'Sign in to open this friend invitation.':'Sign in to see the questions and use them in a round.')+button('Continue with email','signIn');
}
function galleryScreen(v,s){
 switch(s){
 case 'draft':return draft(v)+'<p class="hint"><a href="photo-framing.html">Try the photo framing study ↗</a></p>';
 case 'home':return home(v);
 case 'bell':return notifications(v);
 case 'ballot':return voting(v,false);
 case 'ballotreview':return voting(v,true);
 case 'result':case 'hostresult':case 'below':case 'closed':return summaryCards(v,s==='hostresult',s);
 case 'missed':return title('Voting ended')+notice('This round closed before you submitted a ballot.')+button('Back to Home','tab-home','secondary');
 case 'namedBallots':return title('Submitted ballots')+['Milo Park','Sam','Noor'].map((p,i)=>eventRow(p,p,'Submitted','personBallot-'+i)).join('');
 case 'individual':return title(v.selectedPerson)+'<p class="sub">Karaoke encore · Submitted ballot</p>'+prompts.map((p,i)=>read(p,v.personScores[i]+' / 5')).join('');
 case 'friends':return banner('Friends','friend-sticker')+button('Add friends','addFriend')+switcher(['Your friends','Requests'],v.friendsTab,'fr-')+(v.friendsTab?requests(v):items(eligiblePeople(v)));
 case 'requestDetail':return title('Friend request')+avatar('River')+'<h3>River</h3><p class="sub">@river</p>'+button('Accept request','resolve-accept')+button('Decline request','resolve-decline','secondary');
 case 'addFriend':return banner('Add friends','friend-sticker')+field('Exact username',v.lookup,'lookup')+button('Find account','lookupUser')+'<div data-lookup-result aria-live="polite">'+lookupResult(v)+'</div>'+
    button('Share invite link','shareFriendLink','share-link')+'<div data-share-feedback role="status"></div>';
 case 'groups':return banner('Groups','group-sticker')+button('New group','newGroup')+v.savedGroups.map((g,i)=>'<button class="groupTile" data-act="group-'+i+'"><span><strong>'+esc(g.name)+'</strong><small>'+g.members.length+' members</small></span>'+icon('chev')+'</button>').join('');
 case 'members':return groupDetail(v,false);
 case 'editGroup':return groupDetail(v,true);
 case 'newGroup':return banner('New group','group-sticker')+field('Group name',v.groupName,'groupName')+'<p class="section">Members</p>'+eligiblePeople(v).map(p=>pickRow('member-'+p,p,'',v.groupEdits.has(p))).join('')+button('Save group','saveGroup','primary',v.groupName.trim()?'':'disabled');
 case 'friendLink':case 'templateLink':return linkLanding(s==='friendLink');
 case 'linkSender':return title('Friend invitation')+items(['River'])+'<p class="sub">@river</p><p class="hint">You can invite each other to rate things once you’re friends.</p>'+button('Accept friend request','acceptLink')+button('Not now','tab-home','secondary');
 case 'linkAccepted':return banner('You’re friends now','friend-sticker')+notice('New invitations appear under To vote on Home.')+button('Back to Home','tab-home');
 case 'newTemplate':return templateEditor(v);
 case 'savedTemplate':return savedTemplate(v);
 case 'sharedQuestions':return title('Shared template')+cover(directoryPack)+'<p class="sub">@'+directoryPack.author+'</p>'+templateQuestions(directoryPack)+button('Use template','useShared');
 case 'pendingSend':return title('Delivery unconfirmed')+'<img class="photo" src="'+photo+'" alt="Photo from the pending round"><h3>Friday night set</h3>'+notice('We couldn’t confirm whether your round was sent.')+button('Check delivery','checkSend');
 case 'landing':return identityCard()+title('Round invitation')+'<p class="sub">Sign in to open this invitation.</p>'+button('Continue with email','signIn');
 case 'signIn':return identityCard()+title('Sign in')+field('Email address',v.email,'sampleEmail')+button('Email me a code','requestSampleCode');
 case 'verifyCode':return title('Check your email')+'<p class="sub">Enter the six-digit code for '+esc(v.email)+'.</p>'+formField(v,'Verification code',v.code,'sampleCode')+button('Verify email','verifySample')+button('Use a different email','signIn','secondary');
 case 'setup':return title('Set up your profile')+avatar(v.name)+'<p class="hint">A profile photo is optional.</p>'+formField(v,'Display name',v.name,'setupName')+formField(v,'Username',v.username,'setupHandle')+button('Continue to invitation','finishSetup');
 case 'unavailable':return title('Round unavailable')+'<div class="error-recovery">'+
   warningCopy('Open the link with the account your friend invited, or ask them for a new invitation.')+
   button('Go to Home','tab-home','secondary')+'</div>';
 case 'settings':return title('Settings and privacy')+(v.emailChanged?notice('Email changed.'):'')+'<p class="section">Account</p>'+row('Edit profile','','edit','person')+row('Change email','','changeEmail')+row('Notification settings','','preferences','bell')+'<p class="section">Privacy</p>'+row('Blocked accounts','','blocked')+row('Diagnostic sharing','','diagnostics')+row('Product analytics','','analytics')+button('Delete account','deleteAccount','warnBtn','data-danger');
 case 'blocked':return title('Blocked accounts')+(v.unblocked?notice('No blocked accounts.'):eventRow('Kai','Kai','@kai · Blocked','unblockConfirm'));
 case 'unblockConfirm':return title('Unblock Kai?')+notice('Either of you can send a new friend request after unblocking.')+button('Unblock','unblockSample')+button('Keep blocked','back','secondary');
 case 'changeEmail':return title('Change email')+formField(v,'New email address',v.nextEmail,'nextEmail')+button('Send verification codes','changeCodes');
 case 'currentEmailCode':
 case 'newEmailCode':{
   const current=s==='currentEmailCode';
   return title('Change email')+stepList([{label:'Verify current email',detail:current?'':v.email},{label:'Verify new email'}],current?0:1)+
     '<p class="sub">Enter the code sent to '+esc(current?v.email:v.nextEmail)+'.</p>'+
     formField(v,current?'Code for current email':'Code for new email',v.addressCode,'addressCode')+
     (v.resentEmailCode?notice('A new code is on its way.'):'')+
     button('Verify email','verifyAddress')+button('Send another code','resendAddressCode','secondary');
 }
 case 'diagnostics':return title('Diagnostic sharing')+['App diagnostics','Crash reports'].map((x,i)=>'<label class="pick"><span>'+x+'</span><input type="checkbox" data-localtoggle="'+i+'" '+(v.diag[i]?'checked':'')+'></label>').join('');
 case 'analytics':return title('Product analytics')+notice('Allow measurement of product use for this account. Turn it off to erase linked measurements.')+button(v.analytics?'Turn off and erase analytics':'Allow analytics','toggleAnalytics','secondary');
 case 'deleteAccount':return title('Delete account')+notice('Deleting your account removes your profile, rounds and ratings. The app asks you to verify your identity first.')+button('Keep account','settings','secondary')+'<p class="hint">Identity verification and deletion are outside this sample.</p>';
 case 'activity':return glyphBanner('Your activity','time')+eventRow('Jules','Friday night set','Jules · Your ratings saved','result');
 default:return undefined;
 }
}
function galleryAction(v,action){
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
   v.personScores=[[4,5,4],[4,5,5],[4,4,3]][i];go(v,'individual');return true;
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
   v.templateName='';v.templateQuestions=[''];v.templateDest=0;v.fieldErrors={};go(v,'newTemplate');return true;
 }
 if(action==='addTemplateQ'){
   if(v.templateQuestions.length<10)v.templateQuestions.push('');
   render(v);v.el.querySelector('[data-field="templateQ-'+(v.templateQuestions.length-1)+'"]').focus();return true;
 }
 if(action==='saveTemplate'){
   const name=v.templateName.trim(), questions=v.templateQuestions.map(q=>q.trim());
   const errors={};
   if(!name)errors.templateName='Give your template a name.';
   questions.forEach((q,i)=>{if(!q)errors['templateQ-'+i]='Enter a question.';});
   if(Object.keys(errors).length)return showFieldErrors(v,errors);
   v.personalTemplate={id:'personal-template',title:name,prompts:questions,storage:storageOptions[v.templateDest][1]};
   v.justSavedTemplate=true;v.tab=0;v.query='';v.stack.pop();go(v,'savedTemplate');return true;
 }
 if(action==='openSavedTemplate'){v.justSavedTemplate=false;go(v,'savedTemplate');return true;}
 if(action==='useShared'||action==='useSaved'){importPrompts(v,action==='useShared'?directoryPack:v.personalTemplate);return true;}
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
 if(action==='lookupUser'){v.lookupDone=true;render(v,true);return true;}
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
 if(action==='toggleAnalytics'){v.analytics=!v.analytics;render(v,true);return true;}
 return false;
}
function galleryInput(v,target){
 const {field,pick,localtoggle}=target.dataset;
 if(field && v.fieldErrors[field]){
   delete v.fieldErrors[field];
   document.getElementById(target.getAttribute('aria-describedby')).remove();
   target.removeAttribute('aria-invalid');
   target.removeAttribute('aria-describedby');
 }
 if(pick?.startsWith('member-')){const name=pick.slice(7);if(target.checked)v.groupEdits.add(name);else v.groupEdits.delete(name);return true;}
 if(target.dataset.dest!==undefined){v.templateDest=Number(target.dataset.dest);return true;}
 if(field?.startsWith('templateQ-')){v.templateQuestions[Number(field.split('-')[1])]=target.value;return true;}
 if(localtoggle!==undefined){v.diag[Number(localtoggle)]=target.checked;return true;}
 const fieldKeys={lookup:'lookup',groupName:'groupName',sampleEmail:'email',sampleCode:'code',setupName:'name',setupHandle:'username',nextEmail:'nextEmail',addressCode:'addressCode',templateName:'templateName'};
 if(fieldKeys[field]){
   v[fieldKeys[field]]=target.value;
   if(field==='lookup'){v.lookupDone=false;v.el.querySelector('[data-lookup-result]').replaceChildren();}
   if(field==='groupName')v.el.querySelector('[data-act="saveGroup"]').disabled=!target.value.trim();
   return true;
 }
 return false;
}
function setScreen(index,key){
 const v=views[index], demo=journeys[journeyIndex];
 Object.assign(v,make(v.el.id,key),{
   gallery:true,votes:key==='ballotreview'?[0,5,4]:[null,null,null],submitted:null,
   lookup:'@casey',lookupDone:false,sentRequest:false,fieldErrors:{},earlierPage:'idle',unblocked:false,analytics:false,email:'milo@example.test',code:'',name:'Milo Park',username:'milopark',
   nextEmail:'milo.new@example.test',addressCode:'',emailChanged:false,resentEmailCode:false,diag:[false,false],savedGroups:groups.map(g=>({name:g.name,members:[...g.members]})),
   returnTo:key==='friendLink'||key==='templateLink'?key:'landing',personalTemplate:null,justSavedTemplate:false,
   templateName:'Coffee run',templateQuestions:['Flavor','Would order again'],templateDest:0,
   groupName:key==='newGroup'?'':groups[0].name,groupEdits:new Set(key==='newGroup'?[]:groups[0].members),draftPrompts:[...prompts],
   committed:key==='sent'?{title:'Friday night set',to:['Jules','Sam']}:null
 });
 if(key==='below'||key==='closed')v.count=2;
 // Give every starting screen a way back into its app flow.
 const parents={bell:'home',result:'activity',hostresult:'home',below:'activity',closed:'activity',missed:'home',
   ballot:'home',ballotreview:'ballot',draft:'home',preview:'templates',audience:'draft',friends:'profile',groups:'profile',
   members:'groups',newGroup:'groups',newTemplate:'templates',editGroup:'members',addFriend:'friends',settings:'profile',preferences:'settings',diagnostics:'settings',
   changeEmail:'settings',blocked:'settings',deleteAccount:'settings',templates:'profile',activity:'profile',edit:'profile',
   verifyCode:'signIn',setup:'verifyCode',signIn:'landing'};
 const stack=[key];let parent=parents[key];while(parent){stack.unshift(parent);parent=parents[parent];}v.stack=stack;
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
