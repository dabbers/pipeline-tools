import express from 'express';
import { fileURLToPath } from 'node:url';

// Static files only. The browser runs all steps in memory.
const server=express().use(express.static(fileURLToPath(new URL('../www/',import.meta.url))))
  .listen(Number(process.env.PORT || 8000),'127.0.0.1',()=>{
    console.log('Local editor at http://127.0.0.1:'+server.address().port);
  });
