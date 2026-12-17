import { budgetApi } from '../src/application/budget.js';
import { createRepository, repositoryMode } from '../src/infrastructure/repositoryFactory.js';
import { MockAIGateway } from '../src/ai/mockGateway.js';
import { KnowledgeCognitiveService } from '../src/application/knowledgeService0764.js';
import { createArtifactStorage, storageMode } from '../src/infrastructure/storage/storageFactory.js';
import { buildDocumentBankResponse } from './document-bank-core.js';
import { requireAuthenticated } from '../src/infrastructure/authSession.js';
import { MeetingsV1Service, MeetingValidationError } from '../src/application/meetingsV1.js';
import { handleMeetingAgendaApi } from '../src/application/meetingAgendaV1.js';
import { handleMeetingPreparationApi } from '../src/application/meetingPreparationV110.js';

const send=(res,status,data)=>{
  res.statusCode=status;
  res.setHeader('content-type','application/json; charset=utf-8');
  res.end(JSON.stringify(data));
};

const headersToObject=req=>Object.fromEntries(
  Object.entries(req.headers||{}).map(([k,v])=>[k,String(v)])
);

let appPromise=null;

async function bootApplication(){
  if(appPromise) return appPromise;
  appPromise=(async()=>{
    const repository=createRepository();
    const aiGateway=new MockAIGateway();
    const artifactStorage=createArtifactStorage();
    const service=new KnowledgeCognitiveService(repository,aiGateway,artifactStorage);

    let cognitivePromise=null;
    const getCognitiveService=()=>{
      if(!cognitivePromise){
        cognitivePromise=import('../src/application/cognitiveDocumentUnderstanding077.js')
          .then(({CognitiveDocumentUnderstandingService})=>
            new CognitiveDocumentUnderstandingService(repository,aiGateway,artifactStorage)
          );
      }
      return cognitivePromise;
    };

    return {
      repository,
      service,
      getCognitiveService,
      repositoryMode,
      storageMode
    };
  })();
  try{return await appPromise;}
  catch(e){appPromise=null;throw e;}
}

async function coldBootDiagnostic(){
  const report={version:'0.9.0.9',phase:'static-dependency-graph',steps:[]};
  const step=async(name,fn)=>{
    const started=Date.now();
    try{
      const value=await fn();
      report.steps.push({name,ok:true,ms:Date.now()-started});
      return value;
    }catch(err){
      report.steps.push({
        name,ok:false,ms:Date.now()-started,
        error:{name:err?.name||null,code:err?.code||null,message:err?.message||String(err)}
      });
      throw Object.assign(new Error('DIAGNOSTIC_STEP_FAILED'),{diagnosticReport:report});
    }
  };
  const repository=await step('createRepository',()=>createRepository());
  const aiGateway=await step('new.MockAIGateway',()=>new MockAIGateway());
  const storage=await step('createArtifactStorage',()=>createArtifactStorage());
  const service=await step('new.KnowledgeCognitiveService',()=>new KnowledgeCognitiveService(repository,aiGateway,storage));
  const actor=await step('service.actor',()=>service.actor({'x-org-id':'ORG:SYN-001','x-person-id':'PER:DIAG'}));
  await step('repository.health',async()=>typeof repository.health==='function'?await repository.health():'not-implemented');
  const db=await step('repository.all',()=>repository.all());
  report.stateShape={
    keys:Object.keys(db||{}),
    documents:Array.isArray(db?.documents)?db.documents.length:'not-array',
    artifacts:Array.isArray(db?.artifacts)?db.artifacts.length:'not-array',
    candidates:Array.isArray(db?.candidates)?db.candidates.length:'not-array',
    normalizedDocuments:Array.isArray(db?.normalizedDocuments)?db.normalizedDocuments.length:'not-array',
    documentAnalyses:Array.isArray(db?.documentAnalyses)?db.documentAnalyses.length:'missing-or-not-array'
  };
  const kd=await step('service.knowledgeDocuments(upstream)',()=>service.knowledgeDocuments(actor,'upstream'));
  report.knowledgeSummary=kd?.summary||null;
  report.ok=true;
  return report;
}

/**
 * Meetings V1.2: reuse the existing unified Vercel function.
 * This is an API route inside api/index.js, NOT a new file in api/.
 */
async function handleMeetingsInUnifiedApi(req,res){
  res.setHeader('cache-control','no-store');
  const session=requireAuthenticated(req,res);
  if(!session)return;
  if(!['GET','POST','PUT'].includes(req.method))return send(res,405,{code:'METHOD_NOT_ALLOWED',message:'روش درخواست پشتیبانی نمی‌شود.'});
  if(req.method!=='GET'){
    const ct=String(req.headers['content-type']||'').toLowerCase();
    if(!ct.startsWith('application/json'))return send(res,415,{code:'JSON_REQUIRED',message:'فرمت درخواست باید JSON باشد.'});
    const origin=String(req.headers.origin||'');
    const host=String(req.headers['x-forwarded-host']||req.headers.host||'');
    if(origin){
      try{if(new URL(origin).host!==host)return send(res,403,{code:'ORIGIN_DENIED',message:'درخواست از مبدأ نامعتبر است.'})}
      catch{return send(res,403,{code:'ORIGIN_DENIED',message:'مبدأ درخواست نامعتبر است.'})}
    }
  }
  if(repositoryMode()==='ephemeral-memory')return send(res,503,{code:'DURABLE_STORAGE_REQUIRED',message:'پایگاه داده دائمی برای تقویم جلسات تنظیم نشده است؛ ذخیره موقت مجاز نیست.'});
  const actor={organizationId:'ORG:SYN-001',personId:`ADMIN:${session.u}`};
  const url=new URL(req.url,'https://local');
  const body=()=>{
    if(req.body&&typeof req.body==='object'&&!Array.isArray(req.body))return req.body;
    try{return JSON.parse(req.body||'{}')}catch{return {}}
  };
  try{
    const service=new MeetingsV1Service(createRepository());
    if(req.method==='GET'){
      if(url.searchParams.get('resource')==='directory')return send(res,200,await service.directory(actor));
      return send(res,200,await service.list(actor,{from:url.searchParams.get('from')||null,to:url.searchParams.get('to')||null,includeUnscheduled:true}));
    }
    if(req.method==='POST')return send(res,201,{item:await service.create(actor,body())});
    return send(res,200,{item:await service.update(actor,url.searchParams.get('id'),body())});
  }catch(e){
    console.error('MEETINGS_UNIFIED_API_ERROR',{code:e.code||e.name||'ERROR',message:e.message,stack:e.stack});
    return send(res,e instanceof MeetingValidationError?e.status:500,{
      code:e.code||'MEETING_SAVE_ERROR',
      message:e instanceof MeetingValidationError?e.message:'عملیات جلسات انجام نشد. لطفاً دوباره تلاش کنید.'
    });
  }
}

export default async function handler(req,res){
  const requestUrl=new URL(req.url,'https://local');
  const path=requestUrl.pathname;
  if(path==='/api/v1/budget')return budgetApi(req,res,send);
  if(path==='/api/v1/meetings')return handleMeetingsInUnifiedApi(req,res);
  if(path==='/api/v1/meeting-agendas')return handleMeetingAgendaApi(req,res);
  if(path==='/api/v1/meeting-preparation')return handleMeetingPreparationApi(req,res);

  if(path==='/api/v1/health'&&req.method==='GET'){
    return send(res,200,{status:'ok',version:'0.9.0.9',phase:'static-dependency-graph'});
  }

  if(path==='/api/v1/diagnostics/cold-boot'&&req.method==='GET'){
    try{
      const report=await coldBootDiagnostic();
      return send(res,200,report);
    }catch(e){
      const report=e?.diagnosticReport||{
        version:'0.9.0.9',phase:'cold-boot',ok:false,
        fatal:{name:e?.name||null,code:e?.code||null,message:e?.message||String(e)}
      };
      report.ok=false;
      return send(res,503,report);
    }
  }

  try{
    const app=await bootApplication();
    const {service,repository,getCognitiveService,repositoryMode,storageMode}=app;
    const actor=service.actor(headersToObject(req));
    const decodedPath=decodeURIComponent(path);

    if(path==='/api/v1/knowledge/document-bank'&&req.method==='GET'){
      return send(res,200,await buildDocumentBankResponse(req,repository));
    }

    if(path==='/api/v1/health/ready'&&req.method==='GET'){
      const dbOk=typeof repository.health==='function'?await repository.health():true;
      const st=service.storage;
      const storageOk=typeof st.health==='function'?await st.health():true;
      const durableRequired=String(process.env.REQUIRE_DURABLE_SERVICES||'').toLowerCase()==='true';
      const durableOk=!durableRequired||(repositoryMode()==='postgres'&&storageMode()==='vercel-blob');
      const ok=dbOk&&storageOk&&durableOk;
      return send(res,ok?200:503,{status:ok?'ready':'not_ready',persistence:repositoryMode(),storage:storageMode(),durableRequired,checks:{database:dbOk,storage:storageOk,durable:durableOk}});
    }
    if(path==='/api/v1/me'&&req.method==='GET') return send(res,200,{person:{id:actor.personId,displayName:'حسین امیدی'},organization:{id:actor.organizationId,name:'سازمان نمونه شناختی'},roles:actor.roles,persona:'مدیر راهبردی',assignment:'مدیریت استراتژی و تحول',locale:'fa-IR',direction:'rtl'});
    if(path==='/api/v1/dashboard'&&req.method==='GET') return send(res,200,await service.dashboard(actor));
    if(path==='/api/v1/workspace/morning'&&req.method==='GET') return send(res,200,await service.personalMorningWorkspace(actor));
    if(path==='/api/v1/demo/morning'&&req.method==='POST') return send(res,201,await service.seedSyntheticMorning(actor));
    if(path==='/api/v1/command'&&req.method==='POST') return send(res,200,await service.executeCommand(actor,req.body||{}));
    if(path==='/api/v1/workspace/decision-readiness'&&req.method==='POST') return send(res,200,await service.buildDecisionReadiness(actor,req.body||{}));
    if(path==='/api/v1/workspace/decision-brief'&&req.method==='POST') return send(res,200,await service.buildDecisionBrief(actor,req.body||{}));
    if(path==='/api/v1/workspace/pre-meeting'&&req.method==='POST') return send(res,200,await service.buildPreMeetingIntelligence(actor,req.body||{}));
    if(path==='/api/v1/workspace/live-meeting'&&req.method==='POST') return send(res,200,await service.buildLiveMeetingIntelligence(actor,req.body||{}));
    if(path==='/api/v1/workspace/confirm-decision'&&req.method==='POST') return send(res,200,await service.confirmDecisionCandidate(actor,req.body||{}));
    if(path==='/api/v1/workspace/decision-to-action'&&req.method==='POST') return send(res,200,await service.translateDecisionToAction(actor,req.body||{}));
    if(path==='/api/v1/workspace/authorize-execution'&&req.method==='POST') return send(res,200,await service.authorizeExecutionPlan(actor,req.body||{}));
    if(path==='/api/v1/workspace/execution-monitoring'&&req.method==='POST') return send(res,200,await service.monitorExecution(actor,req.body||{}));
    if(path==='/api/v1/workspace/failure-diagnosis'&&req.method==='POST') return send(res,200,await service.diagnoseNonAchievement(actor,req.body||{}));
    if(path==='/api/v1/workspace/outcome-learning'&&req.method==='POST') return send(res,200,await service.buildOutcomeCausalLearning(actor,req.body||{}));
    if(path==='/api/v1/workspace/anchor-realization'&&req.method==='POST') return send(res,200,await service.updateAnchorRealization(actor,req.body||{}));
    if(path==='/api/v1/workspace/validate-learning'&&req.method==='POST') return send(res,200,await service.validateLearningMemory(actor,req.body||{}));
    if(path==='/api/v1/workspace/retrieve-memory'&&req.method==='POST') return send(res,200,await service.retrieveCognitiveMemory(actor,req.body||{}));
    if(path==='/api/v1/workspace/cognitive-reassessment'&&req.method==='POST') return send(res,200,await service.reassessCognition(actor,req.body||{}));
    if(path==='/api/v1/workspace/evaluate-warning'&&req.method==='POST') return send(res,200,await service.evaluateCognitiveWarning(actor,req.body||{}));
    if(path==='/api/v1/workspace/cognitive-attention'&&req.method==='POST') return send(res,200,await service.buildCognitiveAttention(actor,req.body||{}));
    if(path==='/api/v1/workspace/management-agenda'&&req.method==='POST') return send(res,200,await service.buildManagementAgenda(actor,req.body||{}));
    if(path==='/api/v1/workspace/agenda-readiness'&&req.method==='POST') return send(res,200,await service.assessAgendaReadiness(actor,req.body||{}));
    if(path==='/api/v1/workspace/meeting-orchestration'&&req.method==='POST') return send(res,200,await service.orchestrateMeeting(actor,req.body||{}));
    if(path==='/api/v1/sandbox/demo-state'&&req.method==='GET') return send(res,200,await service.getSandboxDemoState(actor));
    if(path==='/api/v1/documents'&&req.method==='POST') return send(res,201,await service.createDocument(actor,req.body||{}));
    if(path==='/api/v1/documents/upload'&&req.method==='POST') return send(res,201,await service.uploadDocument(actor,req.body||{}));
    if(path==='/api/v1/documents/batch-upload'&&req.method==='POST') return send(res,201,await service.uploadBatch(actor,req.body||{}));
    if(path==='/api/v1/knowledge/inventory'&&req.method==='GET') return send(res,200,await service.knowledgeInventory(actor));
    if(path==='/api/v1/knowledge/documents'&&req.method==='GET') return send(res,200,await service.knowledgeDocuments(actor,requestUrl.searchParams.get('class')||null));
    if(path.startsWith('/api/v1/sources/')&&req.method==='GET'){
      const ref=decodeURIComponent(path.slice('/api/v1/sources/'.length));
      return send(res,200,await service.resolveSourceReference(actor,ref));
    }

    const cam=decodedPath.match(/^\/api\/v1\/documents\/(DOC:[^/]+)\/cognitive-analysis$/);
    if(cam&&req.method==='POST'){const cs=await getCognitiveService();return send(res,200,await cs.analyzeDocumentCognitively(actor,cam[1],req.body||{}));}
    if(cam&&req.method==='GET'){const cs=await getCognitiveService();return send(res,200,await cs.getDocumentAnalysis(actor,cam[1]));}
    const cqm=decodedPath.match(/^\/api\/v1\/documents\/(DOC:[^/]+)\/cognitive-questions$/);
    if(cqm&&req.method==='POST'){const cs=await getCognitiveService();return send(res,200,await cs.answerCognitiveQuestion(actor,cqm[1],req.body||{}));}
    const capm=decodedPath.match(/^\/api\/v1\/documents\/(DOC:[^/]+)\/cognitive-analysis\/approve$/);
    if(capm&&req.method==='POST'){const cs=await getCognitiveService();return send(res,200,await cs.approveDocumentAnalysis(actor,capm[1]));}
    const pm=decodedPath.match(/^\/api\/v1\/documents\/(DOC:[^/]+)\/process$/);
    if(pm&&req.method==='POST') return send(res,200,await service.processDocument(actor,pm[1]));
    const tm=decodedPath.match(/^\/api\/v1\/documents\/(DOC:[^/]+)\/trace$/);
    if(tm&&req.method==='GET') return send(res,200,await service.trace(actor,tm[1]));
    const cm=decodedPath.match(/^\/api\/v1\/candidates\/(CAND:[^/]+)\/review$/);
    if(cm&&req.method==='POST') return send(res,200,await service.reviewCandidate(actor,cm[1],req.body||{}));

    return send(res,404,{code:'NOT_FOUND',message:'مسیر پیدا نشد.'});
  }catch(e){
    console.error(e);
    return send(res,e.code?.includes('NOT_FOUND')?404:e.code?.includes('DENIED')?403:400,{
      code:e.code||'INTERNAL_ERROR',
      message:e.message||'خطای داخلی'
    });
  }
}

