import { createServer } from "node:net"

const port = Number(process.argv[2])
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Port required")
const probe = createServer()
probe.once("error", (error) => {
  console.error(`127.0.0.1:${port} is unavailable (${error.code}).`)
  process.exitCode = 1
})
probe.listen({ host: "127.0.0.1", port, exclusive: true }, () => probe.close())
