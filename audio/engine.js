// One deterministic kernel for the headset, the desktop fallback and tests.
// Playheads use source frames. All ramps and delays use device time.
const engines=['rotor','skimmer','rail','scout','wheel','winch'];
const weights=[.22,.135,.155,.105,.203,.28];
const detune={fire:.034,hit:.082,grab:.078,step:.125,snap:.047,ricochet:.11,launch:.032,shear:.089};
const accents={crash:.55,collapse:.86,drop:.78,breach:1.18,land:.29,cut:.24,kill:.16,blackout:.84,
  seal:.56,ignite:1.85,orbit:.6,unbolt:.26,shear:.67,hoist:.59,dock:1.12};
const sizes={step:1.2,hit:1.28,hurt:.88,fire:1.1,collapse:.93,warn:1.2,grab:1.15,launch:1.1};
const unit=x=>Math.max(0,Math.min(1,x));
const pan=x=>Math.max(-.94,Math.min(.94,x));
function slot(){
  return {clip:null,name:'',time:0,speed:1,volume:0,pan:0,left:0,right:0,priority:0,until:0};
}

export class Engine {
  constructor(bank,hz){
    this.hz=hz;
    this.ratio=bank.rate/hz;
    this.samples=bank.samples;
    this.table=bank.table;
    this.clock=this.hold=this.clearAt=0;
    this.seed=723;
    this.duck=1;
    this.music=.55;
    this.fx=.85;
    this.air=.65;
    this.mid=this.gust=this.incoming=this.strength=this.bearing=this.pass=0;
    this.enabled=true;
    this.kind=-1;
    this.active=this.outage=this.bridge=false;
    this.pool=Array.from({length:20},slot);
    this.loops=['room','wind',...engines,'bolt'].map(name=>{
      const v=slot();
      v.name=name;v.clip=this.table[name];
      return v;
    });
    // Two unequal early reflections. Kill the send as the player goes outside.
    this.echoL=new Float32Array(Math.round(.043*hz));
    this.echoR=new Float32Array(Math.round(.067*hz));
    this.i=this.j=0;
    this.cloud=0;
    this.master=0;
    this.masterSpeed=1-Math.exp(-1/(hz*.006));
  }

  reset(outage=false){
    for(let i=0;i<this.pool.length;i++)this.pool[i].clip=null;
    this.echoL.fill(0);this.echoR.fill(0);
    this.outage=outage;
    this.hold=0;this.duck=1;this.incoming=this.strength=this.gust=0;
    this.clearAt=0;
    this.kind=-1;
  }

  event(name,p,volume){
    if(name==='start')this.reset();
    if(name==='blackout')this.outage=true;
    if(!this.enabled||!this.fx||!this.table[name])return;
    // A busy collapse must not steal an attack's tell. A new cue can
    // replace a lower priority tail, never a more important cue.
    const rank=name==='warn'||name==='launch'||name==='hurt'?3:accents[name]?2:1;
    let v=this.pool[0];
    for(let i=0;i<this.pool.length;i++){
      const a=this.pool[i];
      if(!a.clip){v=a;break;}
      if(a.priority<v.priority||a.priority===v.priority&&a.until<v.until)v=a;
    }
    if(v.clip&&v.priority>rank)return;
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    const variation=detune[name]||0;
    const offset=name==='collapse'?.13:0;
    v.speed=1+variation*(this.seed/2147483648-1);
    v.clip=this.table[name];
    v.name=name;
    v.priority=rank;
    v.time=-offset*this.hz*this.ratio;
    v.volume=volume*(sizes[name]||1);
    v.pan=pan(p);
    v.left=v.volume*Math.sqrt((1-v.pan)*.5);
    v.right=v.volume*Math.sqrt((1+v.pan)*.5);
    v.until=this.clock+(v.clip[1]-v.time)/(v.speed*this.ratio);
    if(accents[name])this.hold=Math.max(this.hold,this.clock+this.hz*accents[name]);
    if(name==='warn'||name==='fire'||name==='launch'||name==='hurt')
      this.clearAt=Math.max(this.clearAt,this.clock+this.hz*(name==='fire'?.088:.20));
  }

  receive(m){
    switch(m.type){
      case 'cue':this.event(m.name,m.pan,m.gain);break;
      case 'levels':
        this.music=unit(m.music);this.air=unit(m.ambience);this.fx=unit(m.effects);break;
      case 'mix':
        this.enabled=m.enabled;this.active=m.active;this.bridge=m.crossing;
        this.outage=m.outage??this.outage;
        if(!m.enabled)this.reset(this.outage);
        else if(!m.active){this.incoming=this.strength=0;this.kind=-1;}
        break;
      case 'reset':this.reset();break;
      case 'motion':
        // The span's passing gunship reuses the rotor. The next motion
        // kind drives the lift drum, independent of bolt proximity.
        this.kind=m.kind===5?0:m.kind===6?5:m.kind;
        this.bearing=pan(m.pan);this.strength=unit(m.power);this.gust=unit(m.air);
        this.pass=pan(m.incomingPan);this.incoming=unit(m.incoming);
        break;
    }
  }

  // Linear interpolation and a constant-power stereo position. Reuse this
  // kernel for sustained and one-shot sounds with different slew times.
  mix(v,l,r,level,p,speed,loop,slew){
    const a=v.clip,source=this.samples,len=a[1],n=l.length;
    const targetL=level*Math.sqrt((1-p)*.5),targetR=level*Math.sqrt((1+p)*.5);
    const dl=(targetL-v.left)*slew/n,dr=(targetR-v.right)*slew/n;
    const step=speed*this.ratio;
    let t=v.time,left=v.left,right=v.right;
    for(let i=0;i<n;i++){
      if(t>=len){
        if(!loop){v.clip=null;break;}
        t-=len;
      }
      if(t>=0){
        const k=t|0,f=t-k,next=k===len-1?(loop?0:k):k+1;
        const x=source[a[0]+k],y=source[a[2]+k];
        l[i]+=left*(x+(source[a[0]+next]-x)*f);
        r[i]+=right*(y+(source[a[2]+next]-y)*f);
      }
      t+=step;left+=dl;right+=dr;
    }
    v.left=left;v.right=right;v.time=t;
  }

  render(l,r,musicL,musicR){
    const n=l.length,dt=n/this.hz;
    l.fill(0);r.fill(0);
    const danger=this.clearAt>this.clock;
    const duck=this.hold>this.clock?.24:danger?.46:1-.45*this.incoming;
    this.duck+=(duck-this.duck)*(1-Math.exp(-dt/(duck<this.duck?.012:.24)));
    const active=this.active&&this.enabled;
    const bed=active?this.music*(this.outage?.045:this.bridge?.34:.50)*this.duck:0;
    const hall=active&&!this.bridge&&!this.outage;
    this.cloud+=((hall?.16:.041)-this.cloud)*(1-Math.exp(-dt/.17));
    const follow=1-Math.exp(-dt/.036);

    for(let i=0;i<this.pool.length;i++){
      const v=this.pool[i];
      if(!v.clip)continue;
      if(v.name==='flyby'||v.name==='haul'||v.name==='spin')v.pan=this.bearing;
      this.mix(v,l,r,v.volume,v.pan,v.speed,false,follow);
    }

    const echoL=this.echoL,echoR=this.echoR;
    const songDelta=(bed-this.mid)*(1-Math.exp(-dt/.023))/n;
    const a=musicL,b=musicR||a;
    for(let k=0;k<n;k++){
      const x=l[k],y=r[k],u=echoL[this.i],v=echoR[this.j];
      echoL[this.i]=x+v*.21;echoR[this.j]=y+u*.18;
      if(++this.i===echoL.length)this.i=0;
      if(++this.j===echoR.length)this.j=0;
      this.mid+=songDelta;
      l[k]=(x+this.cloud*v)*this.fx+(a?a[k]*this.mid:0);
      r[k]=(y+this.cloud*u)*this.fx+(b?b[k]*this.mid:0);
    }

    const ambience=active?this.air*(.54+.46*this.duck):0;
    const slow=1-Math.exp(-dt/.157),fast=1-Math.exp(-dt/.019);
    for(let i=0;i<this.loops.length;i++){
      const v=this.loops[i];
      let level=0,p=0,speed=1,slew=slow;
      if(i===0)level=hall?.49*ambience*(1-.61*this.gust):0;
      else if(i===1){
        level=ambience*(.015+.20*this.gust);
        speed=.75+.36*this.gust;
      }else if(v.name==='bolt'){
        // Imminent danger belongs on the effects bus and stays audible
        // with environmental sounds switched off.
        level=active?.57*this.fx*this.incoming:0;p=this.pass;
        speed=.75+.62*this.incoming;slew=fast;
      }else if(i===this.kind+2){
        level=ambience*weights[this.kind]*this.strength;p=this.bearing;
        speed=.81+.27*this.strength;slew=follow;
      }
      if(level||v.left+v.right>.00001)this.mix(v,l,r,level,p,speed,true,slew);
    }
    // Soft knee for overlapping blasts. Leave the quieter passages linear.
    const master=this.enabled?1:0;
    for(let k=0;k<n;k++){
      this.master+=(master-this.master)*this.masterSpeed;
      const x=l[k]*this.master,y=r[k]*this.master;
      l[k]=limit(x);r[k]=limit(y);
    }
    this.clock+=n;
  }
}
function limit(x){
  const excess=Math.abs(x)-.68;
  return excess<=0?x:Math.sign(x)*(.68+excess/(1+excess/.28));
}
