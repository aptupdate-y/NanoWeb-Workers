// Production adapter. Keep the provider SDK outside the pure worker test bundle.
import puppeteer from '@cloudflare/puppeteer'
import app,{NanoSite as Base} from '../dist/worker.js'
export class NanoSite extends Base {
  async connectLeaseBrowser(sid){const session=await this.env.BROWSER.connectSession(sid);return puppeteer.connect(session.webSocket,sid)}
}
export default app
