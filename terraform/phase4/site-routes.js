function handler(event) {
    var request = event.request;
    var uri = request.uri;
    var roomPage = /^\/r\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(\/.*)?$/.exec(uri);

    if (uri === '/' || (roomPage && (!roomPage[1] || roomPage[1] === '/'))) {
        request.uri = '/portal/index.html';
    } else if (roomPage && /^\/(?:[^/]+\.html|(?:img|css|js|audio|licenses)\/[^]+)$/.test(roomPage[1])) {
        request.uri = '/play' + roomPage[1];
    } else if (uri.endsWith('/')) {
        request.uri = uri + 'index.html';
    } else if (/^\/rules\/v[0-9]+\.[0-9]+\.[0-9]+$/.test(uri) ||
               !uri.substring(uri.lastIndexOf('/') + 1).includes('.')) {
        request.uri = uri + '/index.html';
    }
    return request;
}
