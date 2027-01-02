export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/room/")) {
      const code = url.pathname.split("/")[2]?.toUpperCase();
      if (!/^[A-Z0-9]{4,8}$/.test(code || "")) return new Response("Invalid room code", { status: 400 });
      const id = env.ROOMS.idFromName(code);
      return env.ROOMS.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.players = new Map();
    this.phase = "lobby";
    this.hostId = null;
    this.round = 0;
    this.actions = {};
    this.votes = {};
    this.log = [];
  }
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket required", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID();
    server.serializeAttachment({ id, name: "玩家" });
    server.send(JSON.stringify({ type: "hello", id }));
    return new Response(null, { status: 101, webSocket: client });
  }
  sockets() { return this.ctx.getWebSockets(); }
  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch {} }
  broadcast(data) { for (const ws of this.sockets()) this.send(ws, data); }
  snapshot() {
    return { type: "state", phase: this.phase, round: this.round, hostId: this.hostId,
      players: [...this.players.values()].map(({id,name,alive,role}) => ({id,name,alive,role: role || null})),
      log: this.log.slice(-12) };
  }
  update() { this.broadcast(this.snapshot()); }
  webSocketMessage(ws, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const a = ws.deserializeAttachment() || {};
    if (m.type === "join") {
      if (this.players.size >= 12 && !this.players.has(a.id)) return this.send(ws,{type:"error",message:"房間已滿（最多 12 人）"});
      if (this.phase !== "lobby" && !this.players.has(a.id)) return this.send(ws,{type:"error",message:"遊戲已開始，無法中途加入"});
      a.name = String(m.name || "玩家").trim().slice(0,16) || "玩家";
      ws.serializeAttachment(a);
      this.players.set(a.id,{id:a.id,name:a.name,alive:true,role:null,ws});
      if (!this.hostId) this.hostId = a.id;
      this.send(ws,{type:"joined",id:a.id,hostId:this.hostId});
      this.update();
      return;
    }
    const p = this.players.get(a.id);
    if (!p) return;
    if (m.type === "signal") {
      const target = this.players.get(m.to);
      if (target) this.send(target.ws,{type:"signal",from:a.id,signal:m.signal});
      return;
    }
    if (m.type === "start" && a.id === this.hostId && this.phase === "lobby") {
      if (this.players.size < 6) return this.send(ws,{type:"error",message:"至少需要 6 位玩家才能開始"});
      const ids = [...this.players.keys()];
      const shuffled = ids.sort(() => Math.random() - .5);
      const roles = ["狼人","狼人","預言家","女巫",...Array(Math.max(0,ids.length-4)).fill("村民")];
      shuffled.forEach((id,i) => { const player=this.players.get(id); player.role=roles[i]; this.send(player.ws,{type:"role",role:player.role}); });
      this.round=1; this.phase="night"; this.actions={}; this.log.push("第 1 夜降臨。請各職業選擇行動。"); this.update(); return;
    }
    if (m.type === "night_action" && this.phase === "night" && p.alive) {
      if (!["狼人","預言家","女巫"].includes(p.role)) return;
      if (!this.players.has(m.target) || !this.players.get(m.target).alive) return;
      this.actions[a.id] = {role:p.role,target:m.target};
      const needed=[...this.players.values()].filter(x=>x.alive && ["狼人","預言家","女巫"].includes(x.role)).length;
      if (Object.keys(this.actions).length >= needed) this.resolveNight();
      return;
    }
    if (m.type === "vote" && this.phase === "day" && p.alive) {
      if (!this.players.has(m.target) || !this.players.get(m.target).alive || m.target===a.id) return;
      this.votes[a.id]=m.target;
      const needed=[...this.players.values()].filter(x=>x.alive).length;
      if (Object.keys(this.votes).length >= needed) this.resolveVote();
      return;
    }
    if (m.type === "continue" && a.id === this.hostId && this.phase === "negotiation") {
      this.phase="day"; this.votes={}; this.log.push("談判結束，進入白天投票。"); this.update(); return;
    }
    if (m.type === "next_night" && a.id === this.hostId && this.phase === "day") {
      this.phase="night"; this.round++; this.actions={}; this.log.push("第 "+this.round+" 夜降臨。"); this.update(); return;
    }
  }
  resolveNight() {
    const wolves=Object.values(this.actions).filter(x=>x.role==="狼人").map(x=>x.target);
    const counts={}; wolves.forEach(id=>counts[id]=(counts[id]||0)+1);
    const target=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
    const protectedId=Object.values(this.actions).find(x=>x.role==="女巫")?.target;
    const seer=Object.entries(this.actions).find(([,x])=>x.role==="預言家");
    if (seer) { const found=this.players.get(seer[1].target); this.send(this.players.get(seer[0]).ws,{type:"private",message:found.name+" 的身分是："+found.role}); }
    if (target && target!==protectedId) {
      const victim=this.players.get(target); victim.alive=false; this.log.push("昨夜有人倒下："+victim.name+"。進入談判桌！");
      this.phase="negotiation";
    } else { this.log.push("昨夜平安無事。"); this.phase="day"; }
    this.actions={}; this.update(); this.checkWin();
  }
  resolveVote() {
    const counts={}; Object.values(this.votes).forEach(id=>counts[id]=(counts[id]||0)+1);
    const top=Object.entries(counts).sort((a,b)=>b[1]-a[1]);
    if (top.length && (top.length===1 || top[0][1]>top[1][1])) {
      const victim=this.players.get(top[0][0]); victim.alive=false; this.log.push("投票結果："+victim.name+" 被放逐。進入談判桌！"); this.phase="negotiation";
    } else { this.log.push("票數平手，無人出局。"); this.phase="negotiation"; }
    this.votes={}; this.update(); this.checkWin();
  }
  checkWin() {
    const alive=[...this.players.values()].filter(x=>x.alive);
    const wolves=alive.filter(x=>x.role==="狼人").length;
    if (!wolves || wolves>=alive.length-wolves) {
      this.phase="ended"; this.log.push(wolves===0?"好人陣營獲勝！":"狼人陣營獲勝！");
      this.broadcast({type:"game_over",winner:wolves===0?"好人":"狼人",players:[...this.players.values()].map(({name,role,alive})=>({name,role,alive}))});
      this.update();
    }
  }
  webSocketClose(ws) {
    const a=ws.deserializeAttachment()||{};
    const p=this.players.get(a.id); if(p){p.ws=null; this.log.push(p.name+" 暫時離線。"); this.update();}
  }
}