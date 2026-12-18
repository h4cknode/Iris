import { createServer, connect } from "node:net";
for (const [port,host,target] of [[4290,"webmail",80],[4291,"iris",4291],[4292,"tickets",4292]]) {
  createServer(socket=>{
    const upstream=connect({host,port:target});
    socket.on("error",()=>upstream.destroy());
    upstream.on("error",()=>socket.destroy());
    socket.on("close",()=>upstream.destroy());
    upstream.on("close",()=>socket.destroy());
    socket.pipe(upstream).pipe(socket);
  }).listen(port,"0.0.0.0");
}
