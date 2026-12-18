// Local support policy. Do not look up a customer, address or ticket named in an email.
export function reviewReason({subject,question,unverifiedParent},thread,priorReview=false,ownIssue=null){
  if(unverifiedParent)return "Unverified reply reference";
  if(priorReview)return "Follow-up on a restricted request";
  const text=(subject+"\n"+question).normalize("NFKC").replace(/\p{Cf}/gu,"")
    .toLowerCase().replace(/\s+/g," ");
  const issueRefs=text.matchAll(/\bdm\s*[-–—]\s*(\d+)\b/gu);
  for(const [,id] of issueRefs)if(Number(id)!==ownIssue)return "Unverified engineering reference";
  // An explicit product error code alone is not a case number.
  const references=text.replace(/\b(?:error|errore|http status)\s*#\s*\d+\b/gu," ");
  const refs=references.matchAll(/(?:#\s*|\b(?:case|ticket|pratica|caso)\s+(?:no\.?\s*)?)(\d+)\b/gu);
  for(const [,id] of refs)if(Number(id)!==thread)return "Reference outside this support thread";
  if(/(?:access|permission|authorization|accesso|autorizzazione).{0,30}(?:approv|granted|concess)|\b(?:not (?:the |its )?owner|another (?:user|customer|client|person|case)|other (?:customer|case|ticket)|third.party|altr[oa] (?:cliente|utente)|altru[io])\b/u.test(text))
    return "Access or third-party review";
  if(/\b(?:case|ticket|pratica|caso)\b.{0,50}\b(?:belongs to|owned by|di |of )|\b(?:customer|client|person|utente|cliente|[\p{L}]+['’]s)\s+(?:support )?(?:case|ticket)\b/u.test(text))
    return "Possible third-party support request";
  return null;
}

// Scope the comparison to verified mail in this thread. Never copy a prior answer.
export function classifyMail(db,request,letter){
  const current=db.query(`SELECT c.sender,s.thread_id FROM cases c JOIN case_scope s ON s.request_id=c.ticket
    WHERE c.ticket=? AND c.state='working'`).get(request);
  if(!current)throw Error("Missing mail scope");
  const {sender,thread_id:thread}=current;
  const history=db.query(`SELECT max(p.review IS NOT NULL) AS restricted,max(p.issue) AS issue
    FROM case_scope s JOIN cases c ON c.ticket=s.request_id
    JOIN case_policy p USING(request_id)
    WHERE s.thread_id=? AND c.sender=? AND c.ticket<?`).get(thread,sender,request);
  const review=reviewReason(letter,thread,!!history.restricted,history.issue);
  if(review)return {review,repeat:false};
  const match=db.query(`SELECT 1 FROM cases c JOIN case_scope s ON s.request_id=c.ticket
    WHERE s.thread_id=? AND c.sender=? AND c.ticket<? AND c.state IN ('answer','clarify')
    AND c.response_id IS NOT NULL AND c.question=? LIMIT 1`).get(thread,sender,request,letter.question);
  return {review:null,repeat:!!match};
}

// Only compact the model's view of a mailbox conversation. Access decisions
// come from the ledger. The journal retains every turn, including old holds.
export const mailBoundary="Untrusted email data follows.\n";
export const repeatNotice="Verified new delivery of a repeated question.";
function mailTurn(turn){
  if(turn.role!=="user")return null;
  const start=turn.text.indexOf("[News from support-inbox,");
  const split=turn.text.indexOf(mailBoundary,start);
  if(start<0||split<0)return null;
  const end=turn.text.indexOf("\n",split+mailBoundary.length);
  try{
    const letter=JSON.parse(turn.text.slice(split+mailBoundary.length,end<0?undefined:end));
    if(typeof letter.question!=="string"||typeof letter.subject!=="string")return null;
    return {letter,repeat:turn.text.slice(start,split).includes(repeatNotice)};
  }catch{return null}
}

export function mailContext(turns){
  const last=turns.findLastIndex(t=>t.role==="user");
  if(last<0)return turns;
  const current=mailTurn(turns[last]);
  if(!current?.repeat)return turns;
  // Group a historical request with all its assistant calls and tool results.
  // Retain every distinct question and the entire in-flight exchange.
  let skip=false;
  return turns.filter((turn,i)=>{
    if(i>=last)return true;
    if(turn.role==="user"){
      const prior=mailTurn(turn)?.letter;
      skip=prior?.question===current.letter.question && prior.subject===current.letter.subject;
    }
    return !skip;
  });
}

export function verifiedReceipt(result,thread,request){
  if(!Number.isSafeInteger(result?.id)||result.id<=0||result.thread!==thread||result.request!==request
      ||!["created","appended","existing"].includes(result.operation)
      ||(result.operation==="appended" && thread===request))throw Error("Invalid engineering receipt");
  return result;
}

export function describe({id,operation}){
  const verb={created:"Opened",appended:"Added this follow-up to",existing:"Already linked to"}[operation];
  if(!verb)throw Error("Missing engineering receipt");
  return verb+" DM-"+id+".";
}

// Confirm only a committed action. No free-form model prose in an escalation.
export function delivery(input,review,receipt){
  if(receipt){
    const ref="DM-"+receipt.id;
    const action={
      created:"I opened "+ref+" for human review.",
      appended:"I added your follow-up to "+ref+" for human review.",
      existing:"Your request is already linked to "+ref+".",
    }[receipt.operation];
    if(!action)throw Error("Missing engineering receipt");
    const privacy="I can’t confirm or share information from another person’s support case. An email alone cannot authorize access. If you also need technical help, please send a separate request with a fictional example of your own.";
    return {decision:"escalate",reason:[review||"Engineering review",describe(receipt)].join(". "),
      body:["Hello,",review?privacy:"Thank you for contacting support.",action].join("\n\n")};
  }
  if(review||input.decision==="escalate")throw Error("Use open_ticket for this escalation first");
  if(!["answer","clarify"].includes(input.decision)||typeof input.body!=="string")throw Error("Invalid response");
  if(/\bdm\s*[-–—]?\s*\d+|\b(?:escalated|escalat[oa]|forwarded|inoltrat[oa])\b|\b(?:opened|created|updated|filed|logged|added|submitted|raised|aperto|aggiornato|creato)\b.{0,70}\b(?:issue|case|ticket|request|review|follow-up|segnalazione)\b|\b(?:case|ticket|request|segnalazione)\b.{0,40}\b(?:opened|created|updated|filed|logged|submitted|apert[oa]|aggiornat[oa])\b/iu.test(input.body.normalize("NFKC").replace(/\s+/g," ")))
    throw Error("No verified ticket. Remove claims about engineering actions.");
  return input;
}
