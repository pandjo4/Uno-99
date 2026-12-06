const $=id=>document.getElementById(id);
const screens=["home","lobby","game","rules"];
let socket=null, room=null, me=null, isHost=false, mode="practice", practice=null, toastTimer, shownOnlineRound=0;
const cardDefs=[
 ...Array.from({length:11},(_,n)=>({type:"number",value:n,color:"yellow",label:"Number"})),
 {type:"minus10",value:-10,color:"blue",label:"Minus 10"},
 {type:"playAnother",value:0,color:"green",label:"Play Again"},
 {type:"force2",value:0,color:"red",label:"Force Two"},
 {type:"black99",value:99,color:"black",label:"Black 99"}
];
function freshDeck(){let d=[];let n=0;for(const def of cardDefs){let copies=def.type==="number"?4:def.type==="minus10"?8:def.type==="playAnother"?6:def.type==="force2"?6:8;for(let i=0;i<copies;i++)d.push({...def,id:`c${++n}`});}for(let i=d.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[d[i],d[j]]=[d[j],d[i]];}return d;}
function show(name){screens.forEach(s=>$(`screen-${s}`).classList.toggle("active",s===name));}
function notify(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),2400);}
function modal(title,copy,actions,icon="✦"){ $("modal-title").textContent=title;$("modal-copy").textContent=copy;$("modal-icon").textContent=icon;$("modal-actions").innerHTML="";actions.forEach(a=>{const b=document.createElement("button");b.className=`btn ${a.primary?"btn-primary":"btn-light"}`;b.textContent=a.label;b.onclick=()=>{ $("modal").classList.add("hidden");a.action();};$("modal-actions").appendChild(b);});$("modal").classList.remove("hidden");}
function stats(){try{return JSON.parse(localStorage.getItem("uno99_stats")||'{"wins":0,"losses":0,"streak":0}')}catch{return{wins:0,losses:0,streak:0}}}
function paintStats(){let s=stats();$("wins").textContent=s.wins;$("losses").textContent=s.losses;$("streak").textContent=s.streak>0?`+${s.streak}`:s.streak;}
function record(won){let s=stats();if(won){s.wins++;s.streak=s.streak>=0?s.streak+1:1;}else{s.losses++;s.streak=s.streak<=0?s.streak-1:-1;}localStorage.setItem("uno99_stats",JSON.stringify(s));paintStats();}
function scoreCard(c,score){if(c.type==="number")return score+c.value;if(c.type==="minus10")return Math.max(0,score-10);if(c.type==="black99")return 99;return score;}
function matchFour(hand){const counts=new Map();for(const c of hand){const k=`${c.type}:${c.value}`;counts.set(k,(counts.get(k)||0)+1);if(counts.get(k)>=4)return true;}return false;}
function cardFace(c){return c.type==="number"?String(c.value):c.type==="minus10"?"−10":c.type==="playAnother"?"↻":c.type==="force2"?"2×":"99";}
function typeName(c){return c.type==="number"?"Number":c.type==="minus10"?"Minus 10":c.type==="playAnother"?"Play Again":c.type==="force2"?"Force Two":"Black 99";}
function cardElement(c,clickable,disabled=false){let d=document.createElement("button");d.type="button";d.className=`playing-card card-${c.color} ${clickable?"playable":""} ${disabled?"disabled":""}`;d.innerHTML=`<span class="corner">${cardFace(c)}</span><strong>${cardFace(c)}</strong><small>${typeName(c)}</small>`;d.disabled=!clickable||disabled;if(clickable)d.addEventListener("click",()=>playSelected(c.id,d));return d;}
function setMessage(t){$("game-message").textContent=t;}
function setScore(n){$("score").textContent=n;$("score-ring").classList.toggle("danger",n>=80);$("score-ring").classList.remove("bump");void $("score-ring").offsetWidth;$("score-ring").classList.add("bump");}
function renderDiscard(c){$("discard-top").innerHTML=c?`<span>${cardFace(c)}</span>`:"<span>—</span>";if(c){$("discard-top").style.background=c.color==="yellow"?"#f0c879":c.color==="blue"?"#3988b7":c.color==="green"?"#388b60":c.color==="red"?"#bd5551":"#292e35";$("discard-top").style.color=c.color==="yellow"?"#273328":"white";}}
function renderGame(g){
 if(!g)return;mode=g.mode||mode;
 $("round-tag").textContent=`ROUND ${g.round||1}`;$("score").textContent=g.score;$("score-ring").classList.toggle("danger",g.score>=80);$("deck-count").textContent=g.deckCount??"—";renderDiscard(g.lastCard);
 $("turn-pill").textContent=g.status==="finished"?"ROUND COMPLETE":g.currentPlayerId===me?"YOUR TURN":`${g.currentPlayerName||"OPPONENT"}'S TURN`;
 $("turn-pill").classList.toggle("other",g.currentPlayerId!==me);
 $("round-status").textContent=g.status==="finished"?(g.winnerName?`${g.winnerName} won this round.`:"Round complete."):`${g.currentPlayerName||"Waiting"} is up next.`;
 $("game-room-label").textContent=mode==="practice"?"PRACTICE MATCH":`ROOM ${room?.code||""}`;
 $("my-name").textContent=g.you?.name||"YOU";$("my-hand-count").textContent=`${(g.you?.hand||[]).length} CARDS`;
 $("action-label").textContent=g.you?.active?"YOUR TURN":g.you?.eliminated?"ELIMINATED":"YOUR HAND";
 const canPlay=g.status==="playing"&&g.currentPlayerId===me&&!g.you?.eliminated;
 const hand=$("my-hand");hand.innerHTML="";(g.you?.hand||[]).forEach(c=>hand.appendChild(cardElement(c,canPlay)));
 $("instant-win").classList.toggle("hidden",!g.you?.instantWin||g.status!=="playing");
 const opponents=$("opponents");opponents.innerHTML="";(g.players||[]).filter(p=>p.id!==me).forEach(p=>{let d=document.createElement("div");d.className=`opponent ${p.id===g.currentPlayerId?"current":""} ${p.eliminated?"eliminated":""}`;d.innerHTML=`<span class="avatar">${escapeHtml(p.name.slice(0,1).toUpperCase())}</span><b>${escapeHtml(p.name)}</b><span class="count">${p.eliminated?"OUT":`${p.handCount} cards`}</span>`;opponents.appendChild(d);});
 const standings=$("standings");standings.innerHTML="";$("standings-count").textContent=`${(g.players||[]).length} PLAYERS`;
 (g.players||[]).sort((a,b)=>b.points-a.points).forEach(p=>{let d=document.createElement("div");d.className=`standing-row ${p.id===me?"active-player":""} ${p.eliminated?"out":""}`;d.innerHTML=`<span class="avatar">${escapeHtml(p.name.slice(0,1).toUpperCase())}</span><span>${escapeHtml(p.name)}${p.id===g.hostId?" ★":""}</span><b>${p.points||0}</b>`;standings.appendChild(d);});
 $("admin-game-controls").classList.toggle("hidden",!(isHost&&mode==="online"));
 $("reset-scores").disabled=!isHost;$("new-round").disabled=g.status==="playing";
 if(g.status==="finished"&&g.you&&!practice?.resultShown&&mode==="practice"){practice.resultShown=true;let won=g.winnerId===me;record(won);modal(won?"You win!":"Bot wins this round",won?"You outlasted the bot. Nice play!":"The bot survived this round. Try another strategy.",[{label:"Play again",primary:true,action:startPractice},{label:"Main menu",action:()=>show("home")}],won?"🏆":"↻");}
 if(g.status==="finished"&&mode==="online"){
  $("round-status").textContent=`${g.winnerName||"Round ended"} — scores updated.`;
  if(shownOnlineRound!==g.round){shownOnlineRound=g.round;modal(g.winnerName?`${g.winnerName} wins!`:"Round complete",`${g.reason||"The round has ended."} Scores have been updated.`,[
    ...(isHost?[{label:"Start next round",primary:true,action:()=>socket?.emit("start-round",{roomId:room?.id})}]:[]),
    {label:"Room lobby",action:()=>{show("lobby");if(room)renderLobby(room);}},
    {label:"Leave room",action:()=>{if(room)socket?.emit("leave-room",{roomId:room.id});room=null;show("home");}}
  ],"🏆");}
}
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function playSelected(id,element){if(mode==="online"){if(!socket||!room)return;element.classList.add("out");socket.emit("play-card",{roomId:room.id,cardId:id});}else practicePlay(id,element);}
function connect(){if(socket)return;socket=io();$("connection-label").textContent="Connecting…";socket.on("connect",()=>{$("connection-label").textContent="Connected";});socket.on("disconnect",()=>{$("connection-label").textContent="Reconnecting…";});socket.on("room-update",data=>{room=data;isHost=data.hostId===me;renderLobby(data);if(data.status==="playing"||data.status==="finished"){show("game");$("admin-game-controls").classList.toggle("hidden",!isHost);if(data.game)renderGame(data.game);}});socket.on("game-update",g=>{if(mode==="online"){if(g.status==="playing")$("modal").classList.add("hidden");renderGame(g);if(g.status==="finished"&&g.winnerId){setMessage(`${g.winnerName} wins the round!`);}}});socket.on("notice",m=>notify(m));socket.on("room-error",m=>notify(m));socket.on("kicked",()=>{room=null;show("home");notify("You were removed from the room.");});}
function renderLobby(r){$("lobby-room-title").innerHTML=`Room <em>${r.code}</em>`;$("lobby-code").textContent=r.code;$("player-count").textContent=`${r.players.length}/8`;$("host-label").textContent=isHost?"YOU ARE THE HOST":"GUEST";$("lobby-admin").classList.toggle("hidden",!isHost);$("start-round").textContent=r.status==="finished"?"Start next round":"Start game";$("start-round").disabled=!isHost||r.players.length<2;const list=$("lobby-players");list.innerHTML="";r.players.forEach(p=>{let row=document.createElement("div");row.className="player-row";row.innerHTML=`<span class="avatar">${escapeHtml(p.name.slice(0,1).toUpperCase())}</span><b>${escapeHtml(p.name)}</b><small>${p.id===r.hostId?"HOST · ":""}${p.points||0} PTS</small>`;if(isHost&&p.id!==me){let kick=document.createElement("button");kick.className="text-button";kick.textContent="Remove";kick.onclick=()=>socket.emit("kick-player",{roomId:r.id,targetId:p.id});row.appendChild(kick);}list.appendChild(row);});$("lobby-message").textContent=r.status==="playing"?"A round is in progress.":r.players.length<2?"Waiting for at least one more player…":"Everyone is in. Host can start the game.";}
function enterRoom(data){room=data;me=data.playerId;mode="online";isHost=data.hostId===me;show("lobby");renderLobby(data);}
function namePrompt(){let n=prompt("Choose your player name (2–16 characters):","Player");if(n===null)return null;n=n.trim().slice(0,16);if(n.length<2){notify("Name must be at least 2 characters.");return null;}return n;}
$("create-room").onclick=()=>{let name=namePrompt();if(!name)return;connect();socket.emit("create-room",{name},res=>{if(res?.error)notify(res.error);else enterRoom(res);});};
$("join-room").onclick=()=>{let name=namePrompt();if(!name)return;let code=$("room-code").value.trim().toUpperCase();if(!code){notify("Enter a room code first.");return;}connect();socket.emit("join-room",{name,code},res=>{if(res?.error)notify(res.error);else enterRoom(res);});};
$("room-code").addEventListener("input",e=>e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""));
$("copy-invite").onclick=async()=>{let url=`${location.origin}${location.pathname}?room=${room?.code||""}`;try{await navigator.clipboard.writeText(url);notify("Invite link copied!");}catch{prompt("Copy this invite link:",url);}};
$("start-round").onclick=()=>socket?.emit("start-round",{roomId:room?.id});$("lobby-reset-scores").onclick=()=>{if(confirm("Reset every player room score to zero?"))socket?.emit("reset-scores",{roomId:room?.id});};
$("leave-lobby").onclick=()=>{if(room)socket?.emit("leave-room",{roomId:room.id});room=null;show("home");};
$("game-back").onclick=()=>{if(mode==="online"&&room)socket?.emit("leave-room",{roomId:room.id});room=null;practice=null;show("home");};
$("reset-scores").onclick=()=>{if(confirm("Reset every player's room score to zero?"))socket.emit("reset-scores",{roomId:room.id});};
$("new-round").onclick=()=>socket?.emit("start-round",{roomId:room?.id});
$("start-practice").onclick=startPractice;
$("show-rules").onclick=()=>show("rules");$("rules-back").onclick=()=>show("home");$("logo-home").onclick=e=>{e.preventDefault();if(room&&socket)socket.emit("leave-room",{roomId:room.id});room=null;practice=null;show("home");};
function startPractice(){mode="practice";room=null;let difficulty=$("difficulty").value;let names=["You","Bot"];let deck=freshDeck();let players=names.map((name,i)=>({id:i===0?"you":"bot",name,hand:[],points:0,eliminated:false}));players.forEach(p=>{for(let i=0;i<4;i++)p.hand.push(deck.pop());});practice={score:0,deck,discard:[],players,current:0,actions:1,forceTwo:false,status:"playing",difficulty,resultShown:false,round:1};me="you";show("game");if(matchFour(players[0].hand))finishPractice("you","You were dealt four identical cards.");else if(matchFour(players[1].hand))finishPractice("bot","Bot was dealt four identical cards.");else renderPractice();}
function practiceSnapshot(){let p=practice;return{mode:"practice",round:p.round,status:p.status,score:p.score,deckCount:p.deck.length,lastCard:p.discard.at(-1)||null,currentPlayerId:p.players[p.current]?.id,currentPlayerName:p.players[p.current]?.name,winnerId:p.winnerId,winnerName:p.winnerName,hostId:"you",you:{name:"You",hand:p.players[0].hand,active:p.current===0,eliminated:false,instantWin:matchFour(p.players[0].hand)},players:p.players.map(x=>({id:x.id,name:x.name,points:x.points,handCount:x.hand.length,eliminated:x.eliminated}))};}
function renderPractice(){let p=practice;renderGame(practiceSnapshot());$("game-room-label").textContent=`PRACTICE · ${p.difficulty.toUpperCase()}`;$("round-status").textContent=p.status==="finished"?`${p.winnerName} won.`:p.current===0?"Your turn.":"Bot is thinking…";$("turn-pill").textContent=p.status==="finished"?"ROUND COMPLETE":p.current===0?"YOUR TURN":"BOT'S TURN";$("turn-pill").classList.toggle("other",p.current!==0);}
function drawPractice(p){if(!p.deck.length&&p.discard.length){p.deck=p.discard.splice(0);for(let i=p.deck.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[p.deck[i],p.deck[j]]=[p.deck[j],p.deck[i]];}}return p.deck.pop()||null;}
function refillPractice(player){while(player.hand.length<4){let c=drawPractice(practice);if(!c)break;player.hand.push(c);}}
function practicePlay(id,element){let p=practice;if(p.status!=="playing"||p.current!==0)return;let player=p.players[0],idx=player.hand.findIndex(c=>c.id===id);if(idx<0)return;const card=player.hand[idx];element?.classList.add("out");setTimeout(()=>resolvePractice(0,card),300);}
function resolvePractice(who,card){let p=practice;if(p.status!=="playing")return;let player=p.players[who],idx=player.hand.findIndex(c=>c.id===card.id);if(idx>=0)player.hand.splice(idx,1);p.discard.push(card);p.score=scoreCard(card,p.score);if(p.score>=100){player.eliminated=true;let survivor=p.players[1-who];survivor.points++;finishPractice(survivor.id,`${player.name} pushed the score to ${p.score} and was eliminated.`);return;}
 refillPractice(player);
 if(matchFour(player.hand)){finishPractice(player.id,`${player.name} collected four identical cards.`);return;}
 if(card.type==="force2")p.forceTwo=true;
 if(card.type!=="playAnother")p.actions--;
 if(p.actions>0){renderPractice();if(who===1)setTimeout(aiPractice,500);return;}
 p.actions=p.forceTwo?2:1;p.forceTwo=false;p.current=1-who;renderPractice();if(p.current===1)setTimeout(aiPractice,650);
}
function finishPractice(winner,reason){let p=practice;p.status="finished";p.winnerId=winner;p.winnerName=winner==="you"?"You":"Bot";p.players.filter(x=>x.id!==winner).forEach(x=>{});if(winner==="you")p.players[0].points+=2;else p.players[1].points+=2;renderPractice();setMessage(reason);}
function aiPractice(){let p=practice;if(!p||p.status!=="playing"||p.current!==1)return;let hand=p.players[1].hand,scored=hand.map(c=>{let s=scoreCard(c,p.score);let v=s>=100?-10000:0;let d=p.difficulty;if(s<100){v+=p.actions===1?s*1.3:-Math.abs(s-48)*.6;if(c.type==="minus10")v+=p.score>65?30:p.score>35?10:-5;if(c.type==="force2")v+=p.score>60?20:8;if(c.type==="playAnother")v+=d==="easy"?4:13;if(c.type==="black99")v+=hand.filter(x=>x.type==="black99").length>=3?-50:10;if(d==="ultra")v+=Math.random()*1.5;if(d==="hard"||d==="ultra")v+=c.type==="number"&&s>88&&p.actions===1?10:0;}return{c,v};}).sort((a,b)=>b.v-a.v);let pick;if(p.difficulty==="easy"&&Math.random()<.35)pick=hand[Math.floor(Math.random()*hand.length)];else if(p.difficulty==="medium"&&Math.random()<.16)pick=scored[Math.min(1,scored.length-1)].c;else pick=scored[0]?.c||hand[0];if(matchFour(hand)){finishPractice("bot","Bot collected four identical cards.");return;}resolvePractice(1,pick);}
$("instant-win").onclick=()=>{if(mode==="online")socket?.emit("claim-four-kind",{roomId:room?.id});else if(practice?.current===0&&matchFour(practice.players[0].hand))finishPractice("you","You collected four identical cards.");};
$("difficulty").onchange=()=>{};
window.addEventListener("load",()=>{paintStats();let code=new URLSearchParams(location.search).get("room");if(code){$("room-code").value=code.toUpperCase();}});
