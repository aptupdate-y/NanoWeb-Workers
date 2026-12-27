// Pages advanced mode. The browser's origin must survive the service binding.
export default {
  fetch(request, env) {
    return env.NANO.fetch(request)
  }
}
