// O testemunho de sondagem: um cilindro analítico, sem malha, com cinco camadas e uma falha.
// Unidades: tudo dividido pelo raio, então a rocha não muda de grão quando a câmera chega perto.
export const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";

export const FRAGMENT = `precision highp float;
uniform vec2 res; uniform vec4 pose; uniform float rot; uniform float pick; uniform float dim; uniform float fade;
float h3(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yzx+33.33); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*n3(p); p=p*2.03+7.1; a*=.5; } return s; }
void main(){
  // pose: centro x, raio, topo e altura de uma camada, em pixels do canvas
  vec2 px=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);
  float R=pose.y; float x=(px.x-pose.x)/R; float yy=(px.y-pose.z)/R; float H=pose.w*5./R;
  float edge=(1.-smoothstep(1.-2.5/R,1.,abs(x)))*fade;
  float z=sqrt(max(0.,1.-x*x)); float c=cos(rot),s=sin(rot);
  float base=yy-z*.3; float cap=length(vec2(x,yy/.3));
  bool top=base<0.;
  if(top) edge*=1.-smoothstep(1.-6./R,1.,cap);
  edge*=1.-smoothstep(-2.5/R,0.,base-(H-.3));
  if(edge<=0.){ gl_FragColor=vec4(0.); return; }

  // a face de cima, cortada pela broca: os anéis da mesma rocha da primeira camada
  if(top){
    vec3 Q=vec3(x*c+(yy/.3)*s,0.,-x*s+(yy/.3)*c);
    float ring=.5+.5*sin(length(Q.xz+(fbm(Q*1.4)-.5)*.5)*34.);
    vec3 face=mix(vec3(.86,.77,.78),vec3(.80,.53,.58),smoothstep(.45,.95,ring)*.7)*(.86+.24*fbm(Q*26.));
    gl_FragColor=vec4(face*.92*edge,edge); return;
  }

  float y=base+.2; vec3 P=vec3(x*c+z*s,y,-x*s+z*c);
  float fp=(y-H*.47)-P.x*1.15-P.z*.35+(fbm(P*3.)-.5)*.1;
  float side=step(0.,fp); float d=y+(side-.5)*.34;
  d+=(fbm(P*vec3(1.3,.7,1.3))-.5)*.42+P.x*.07;
  float u=clamp(d/H*5.,.12,4.88); float k=floor(u),f=fract(u);
  float grain=fbm(P*26.),fine=h3(floor(P*150.)); float speck=1.-smoothstep(.3,.62,length(fract(P*150.)-.5));
  float w=d+(fbm(P*vec3(2.6,4.,2.6))-.5)*.32;
  vec3 col; float gloss=.18;
  if(k<.5){ float b=.5+.5*sin(w*58.); col=mix(vec3(.90,.80,.81),vec3(.83,.55,.60),smoothstep(.45,.95,b)*.75); col*=.88+.24*grain; }
  else if(k<1.5){ float b=.5+.5*sin(w*34.+sin(w*11.)*2.); col=mix(vec3(.74,.29,.39),vec3(.88,.57,.63),smoothstep(.3,.9,b)); col=mix(col,vec3(.97,.86,.87),smoothstep(.93,1.,b)*.8); gloss=.45; }
  else if(k<2.5){ col=mix(vec3(.34,.38,.41),vec3(.52,.57,.60),smoothstep(.3,.7,fbm(P*vec3(4.,15.,4.)))); float v=abs(fbm(P*3.6+3.)-.5); col=mix(col,vec3(.86,.45,.54),(1.-smoothstep(.0,.022,v))*.9); }
  else if(k<3.5){ col=vec3(.16,.19,.21)*(.6+.9*grain); col+=step(.955,fine)*speck*vec3(.52,.57,.60); }
  else { float b=.5+.5*sin(w*20.); col=mix(vec3(.13,.06,.085),vec3(.36,.12,.19),smoothstep(.5,1.,b)); gloss=.9; }
  float seam=min(k<.5?1.:f,k>3.5?1.:1.-f)*H/5.; col*=mix(.45,1.,smoothstep(.0,.018,seam));
  col*=mix(.12,1.,smoothstep(.006,.026,abs(fp)));
  float off=clamp(abs(k-pick),0.,1.); col=mix(col,vec3(dot(col,vec3(.3,.5,.2)))*vec3(.34,.38,.41),off*dim*.88);
  float bump=(grain-.5)*.35; vec3 N=normalize(vec3(x+bump*.4,bump*.5,z));
  float key=max(0.,dot(N,normalize(vec3(-.62,-.25,.74)))); float rim=pow(1.-z,3.)*max(0.,x);
  col=col*(.10+1.02*key)+rim*vec3(.20,.25,.28)*.8;
  col+=gloss*pow(max(0.,dot(N,normalize(vec3(-.36,-.14,.92)))),42.)*vec3(.9,.86,.88)*.42;
  gl_FragColor=vec4(pow(max(col,0.),vec3(.92))*edge,edge);
}`;
