const backendPort = import.meta.env.VITE_SERVER_PORT || '9006';
const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';

const backendHost = import.meta.env.DEV
  ? `${window.location.hostname}:${backendPort}`
  : window.location.host;

export const backendEndpoint = backendHost;
export const backendWsUrl = `${wsProtocol}://${backendHost}/local`;
export const backendSshWsUrl = `${wsProtocol}://${backendHost}/ssh`;
