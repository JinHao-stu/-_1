'use strict'

const { request: httpRequest } = require('node:http')
const { request: httpsRequest } = require('node:https')

function createNodeMcpRequest() {
  return (url, options) => (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options)
}

module.exports = { createNodeMcpRequest }
