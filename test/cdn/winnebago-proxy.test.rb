require 'minitest/autorun'
require 'yaml'
require 'open3'

class WinnebagoProxyTest < Minitest::Test
  ROOT = File.expand_path('../..', __dir__)
  CONFIG = YAML.safe_load(File.read(File.join(ROOT, 'config-eds/cdn.yaml')))
  DATA = CONFIG.fetch('data')
  SELECTORS = DATA.fetch('originSelectors')
  ROUTE = SELECTORS.fetch('rules').find { |rule| rule['name'] == 'route-winnebago-inventory-data' }
  HOST = 'winnebago.xsc.demo.adobe.com'
  PATH = '/winnebago/inventory/index.json'
  VEHICLE = '/winnebago/inventory/003ba944-9c5e-4958-91b3-2a7f134d25b8.json'
  IMAGE = '/winnebago/inventory/media_dc0c2b4d82d5379f3860089a7b1f4e85eb2b58c4.jpg'
  BASE = '5cce8f7'

  def matches?(condition, request)
    return true if condition == '*'
    if condition.key?('allOf')
      condition.fetch('allOf').all? { |child| matches?(child, request) }
    elsif condition.key?('anyOf')
      condition.fetch('anyOf').any? { |child| matches?(child, request) }
    else
      value = request.fetch(condition.fetch('reqProperty'))
      if condition.key?('equals')
        value == condition.fetch('equals')
      elsif condition.key?('in')
        condition.fetch('in').include?(value)
      elsif condition.key?('matches')
        Regexp.new(condition.fetch('matches')).match?(value)
      else
        !Regexp.new(condition.fetch('doesNotMatch')).match?(value)
      end
    end
  end

  def request(host = HOST, path = PATH, method = 'GET', query = '')
    { 'domain' => host, 'originalPath' => path, 'path' => path,
      'method' => method, 'queryString' => query }
  end

  def test_read_only_data_selects_fixed_origin_without_rewriting_pagination_or_media_queries
    [PATH, VEHICLE, IMAGE, IMAGE.sub('.jpg', '.jpeg'), IMAGE.sub('.jpg', '.png'),
     IMAGE.sub('.jpg', '.webp')].each do |path|
      %w[GET HEAD].each do |method|
        ['', 'offset=1&limit=1', 'offset=65&limit=1', 'offset=66&limit=100',
         'width=750&format=webp&optimize=medium'].each do |query|
          req = request(HOST, path, method, query)
          first = SELECTORS.fetch('rules').find { |rule| matches?(rule.fetch('when'), req) }
          assert_equal ROUTE, first
          DATA.fetch('requestTransformations').fetch('rules').each do |rule|
            next unless matches?(rule.fetch('when'), req)
            assert rule.fetch('actions').all? { |action| action.key?('reqHeader') }, rule.fetch('name')
          end
        end
      end
    end
    assert_equal(
      { 'type' => 'selectOrigin', 'originName' => 'winnebago-catalog-data', 'skipCache' => true,
        'headers' => { 'X-Forwarded-Host' => HOST } },
      ROUTE.fetch('action')
    )
    origin = SELECTORS.fetch('origins').find { |item| item['name'] == 'winnebago-catalog-data' }
    assert_equal(
      { 'name' => 'winnebago-catalog-data', 'domain' => 'main--parker--ynaka-adobe.aem.network',
        'forwardHost' => false, 'forwardCookie' => false, 'forwardAuthorization' => false },
      origin
    )
  end

  def test_pages_code_unrelated_data_other_catalogs_hosts_and_writes_are_not_proxied
    %w[
      / /inventory /inventory/003ba944-9c5e-4958-91b3-2a7f134d25b8
      /winnebago/inventory /winnebago/inventory/index.json/
      /winnebago/inventory/index.json/extra /winnebago/inventory/index.json.html
      /winnebago/inventory/003ba944-9c5e-4958-91b3-2a7f134d25b8
      /winnebago/inventory/003ba944-9c5e-4958-91b3-2a7f134d25b8.json/extra
      /winnebago/inventory/arbitrary.json /winnebago/inventory/index.json.bak
      /winnebago/inventory/media_dc0c2b4d82d5379f3860089a7b1f4e85eb2b58c4.svg
      /winnebago/inventory/media_dc0c2b4d82d5379f3860089a7b1f4e85eb2b58c4.jpg/extra
      /winnebago/inventory/media_short.jpg /winnebago/inventory/../products/index.json
      /winnebago/inventory/subdirectory/index.json /winnebago/inventory/media_foo.js
      /us/en/products/index.json /index.json /products/index.json /api/products
      /scripts/scripts.js /styles/styles.css /blocks/header/header.js
    ].each do |path|
      refute matches?(ROUTE.fetch('when'), request(HOST, path)), path
    end
    %w[
      parker.ynaka-adobe.com chevronlubricants.ynaka-adobe.com
      suresmile.ynaka-adobe.com 3m.ynaka-adobe.com xsc-demo.ynaka-adobe.com
      winnebago.xsc.demo.adobe.com.evil.example main--winnebago--ynaka-adobe.aem.page
      main--winnebago--ynaka-adobe.aem.live main--parker--ynaka-adobe.aem.network
    ].each do |host|
      [PATH, VEHICLE, IMAGE].each do |path|
        refute matches?(ROUTE.fetch('when'), request(host, path)), "#{host} #{path}"
      end
    end
    %w[POST PUT PATCH DELETE OPTIONS CONNECT TRACE].each do |method|
      [PATH, VEHICLE, IMAGE].each do |path|
        refute matches?(ROUTE.fetch('when'), request(HOST, path, method)), "#{method} #{path}"
      end
    end
  end

  def test_successes_and_errors_are_not_cached_downstream
    cache = DATA.fetch('responseTransformations').fetch('rules')
                .find { |rule| rule['name'] == 'no-store-winnebago-inventory-data' }
    assert_equal ROUTE.fetch('when'), cache.fetch('when')
    assert_equal(
      %w[Cache-Control Surrogate-Control CDN-Cache-Control].map do |header|
        { 'type' => 'set', 'respHeader' => header, 'value' => 'no-store' }
      end,
      cache.fetch('actions')
    )
  end

  def test_all_preexisting_configuration_is_unchanged
    yaml, status = Open3.capture2('git', 'show', "#{BASE}:config-eds/cdn.yaml", chdir: ROOT)
    assert status.success?
    current = YAML.safe_load(File.read(File.join(ROOT, 'config-eds/cdn.yaml')))
    current.fetch('data').fetch('originSelectors').fetch('rules')
           .reject! { |rule| %w[route-winnebago-inventory-data route-winnebago-dealers].include?(rule['name']) }
    current.fetch('data').fetch('originSelectors').fetch('origins')
           .reject! { |origin| origin['name'] == 'winnebago-catalog-data' }
    current.fetch('data').fetch('responseTransformations').fetch('rules')
           .reject! { |rule| %w[no-store-winnebago-inventory-data no-store-winnebago-dealers noindex-winnebago].include?(rule['name']) }
    current.fetch('data').fetch('requestTransformations').fetch('rules')
           .reject! { |rule| %w[strip-winnebago-dealers-host set-winnebago-dealers-host].include?(rule['name']) }
    assert_equal YAML.safe_load(yaml), current
  end
end
