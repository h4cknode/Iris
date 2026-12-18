#!/bin/sh
# Operator action. Preserve every snapshot and all mail, ticket and journal records.
set -eu
cd "$(dirname "$0")"
docker compose exec -T iris bun - <<'JS'
import {Database} from "bun:sqlite";
import {renameSync} from "node:fs";
import {active} from "./release.js";
const db=new Database("/state/desk.db");
db.transaction(()=>{
  const hash=active();
  if(!/^[a-f0-9]{64}$/.test(hash)||
    !db.query("SELECT 1 FROM pilot WHERE phase='complete' AND version=?").get(hash)||
    db.query("SELECT 1 FROM pilot WHERE phase NOT IN ('complete','held')").get()||
    db.query("SELECT 1 FROM cases WHERE state IN ('working','sending')").get())
    throw Error("Expected an idle, completed lab");
  renameSync("/releases/current","/releases/archived-"+hash);
  console.log("Preserved release",hash,"and switched to the original lab.");
}).immediate();
JS
