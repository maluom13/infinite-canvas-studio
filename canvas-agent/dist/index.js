#!/usr/bin/env node
if(process.argv[2]==="mcp"){let{startMcpServer:t}=await import("./shared-4BTLEZVP.js");await t()}else{let{startHttpServer:t}=await import("./shared-GTTFWDCU.js");t()}
