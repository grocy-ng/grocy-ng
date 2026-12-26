<?php

namespace Grocy\Controllers\Api;

use Grocy\Controllers\BaseController;
use LessQL\Result;
use Psr\Http\Message\ResponseInterface as Response;
use Slim\Exception\HttpException;

class BaseApiController extends BaseController
{
	const PATTERN_FIELD = '[A-Za-z_][A-Za-z0-9_]+';
	const PATTERN_OPERATOR = '!?((>=)|(<=)|=|~|<|>|(§))';
	const PATTERN_VALUE = '[A-Za-z\p{L}\p{M}0-9*_.$#^| -\\\]+';

	protected $OpenApiSpec = null;

	protected function ApiResponse(Response $response, $data, $cache = false)
	{
		if ($cache)
		{
			$response = $response->withHeader('Cache-Control', 'max-age=2592000');
		}

		$response->getBody()->write(json_encode($data));
		return $response;
	}

	protected function EmptyApiResponse(Response $response, $status = 204)
	{
		return $response->withStatus($status);
	}

	protected function GenericErrorResponse(Response $response, $errorMessage, $status = 400)
	{
		$response = $response->withStatus($status);

		return $this->ApiResponse($response, [
			'error_message' => $this->HideDatabaseError($errorMessage)
		]);
	}

	protected function HideDatabaseError(string $errorMessage): string
	{
		if (!str_starts_with($errorMessage, 'SQLSTATE'))
		{
			return $errorMessage;
		}

		if (str_contains($errorMessage, 'UNIQUE constraint'))
		{
			return 'An object with the same value already exists';
		}

		return str_contains($errorMessage, 'no such column') ? 'Unknown field' : 'Invalid or missing data';
	}

	protected function RequireFields(array $requestBody, array $fields): void
	{
		foreach ($fields as $field)
		{
			if (!isset($requestBody[$field]))
			{
				throw new \DomainException('Missing required field: ' . $field);
			}
		}
	}

	public function FilteredApiResponse(Response $response, Result $data, array $query)
	{
		$data = $this->QueryData($data, $query);
		return $this->ApiResponse($response, $data);
	}

	protected function QueryData(Result $data, array $query)
	{
		if (isset($query['query']))
		{
			$data = $this->FilterData($data, $query['query']);
		}

		if (isset($query['limit']) || isset($query['offset']))
		{
			if (!isset($query['limit']))
			{
				$query['limit'] = -1;
			}

			$data = $data->limit(intval($query['limit']), intval($query['offset'] ?? 0));
		}

		if (isset($query['order']))
		{
			$parts = explode(':', $query['order']);

			if (!preg_match('/^' . self::PATTERN_FIELD . '$/D', $parts[0]))
			{
				throw new \DomainException('Invalid sort column');
			}

			if (count($parts) == 1)
			{
				$data = $data->orderBy($parts[0]);
			}
			else
			{
				if ($parts[1] != 'asc' && $parts[1] != 'desc')
				{
					throw new \DomainException('Invalid sort order ' . $parts[1]);
				}

				$data = $data->orderBy($parts[0], $parts[1]);
			}
		}

		return $data;
	}

	protected function FilterData(Result $data, array $query): Result
	{
		foreach ($query as $q)
		{
			$matches = [];
			preg_match(
				'/(?P<field>' . self::PATTERN_FIELD . ')'
				. '(?P<op>' . self::PATTERN_OPERATOR . ')'
				. '(?P<value>' . self::PATTERN_VALUE . ')/u',
				$q,
				$matches
			);

			if (!array_key_exists('field', $matches) || !array_key_exists('op', $matches) || !array_key_exists('value', $matches))
			{
				throw new \DomainException('Invalid query');
			}

			$sqlOrNull = '';
			if (strtolower($matches['value']) == 'null')
			{
				$sqlOrNull = ' OR ' . $matches['field'] . ' IS NULL';
			}

			switch ($matches['op'])
			{
				case '=':
					$data = $data->where($matches['field'] . ' = ?' . $sqlOrNull, $matches['value']);
					break;
				case '!=':
					$data = $data->where($matches['field'] . ' != ?' . $sqlOrNull, $matches['value']);
					break;
				case '~':
					$data = $data->where($matches['field'] . ' LIKE ?', '%' . $matches['value'] . '%');
					break;
				case '!~':
					$data = $data->where($matches['field'] . ' NOT LIKE ?', '%' . $matches['value'] . '%');
					break;
				case '<':
					$data = $data->where($matches['field'] . ' < ?', $matches['value']);
					break;
				case '>':
					$data = $data->where($matches['field'] . ' > ?', $matches['value']);
					break;
				case '>=':
					$data = $data->where($matches['field'] . ' >= ?', $matches['value']);
					break;
				case '<=':
					$data = $data->where($matches['field'] . ' <= ?', $matches['value']);
					break;
				case '§':
					$data = $data->where($matches['field'] . ' REGEXP ?', $matches['value']);
					break;
			}
		}

		return $data;
	}

	protected function GetOpenApispec()
	{
		if ($this->OpenApiSpec == null)
		{
			$this->OpenApiSpec = json_decode(file_get_contents(__DIR__ . '/../../grocy.openapi.json'));
		}

		return $this->OpenApiSpec;
	}

	private static $htmlPurifierInstance = null;
	protected function GetParsedAndFilteredRequestBody($request, bool $bodyOptional = false)
	{
		if ($request->getHeaderLine('Content-Type') != 'application/json')
		{
			throw new HttpException($request, 'Bad Content-Type', 400);
		}

		if (self::$htmlPurifierInstance == null)
		{
			$htmlPurifierConfig = \HTMLPurifier_Config::createDefault();
			$htmlPurifierConfig->set('Cache.SerializerPath', GROCY_DATAPATH . '/viewcache');
			$htmlPurifierConfig->set('HTML.Allowed', 'div,b,strong,i,em,u,a[href|title|target],iframe[src|width|height|frameborder],ul,ol,li,p[style],br,span[style],img[style|width|height|alt|src],table[border|width|style],tbody,tr,td,th,blockquote,*[style|class|id],h1,h2,h3,h4,h5,h6');
			$htmlPurifierConfig->set('Attr.EnableID', true);
			$htmlPurifierConfig->set('HTML.SafeIframe', true);
			$htmlPurifierConfig->set('CSS.AllowedProperties', 'font,font-size,font-weight,font-style,font-family,text-decoration,padding-left,color,background-color,text-align,width,height');
			$htmlPurifierConfig->set('URI.AllowedSchemes', ['data' => true, 'http' => true, 'https' => true]);
			$htmlPurifierConfig->set('URI.SafeIframeRegexp', '%^.*%'); // Allow any iframe source
			$htmlPurifierConfig->set('CSS.MaxImgLength', null);

			self::$htmlPurifierInstance = new \HTMLPurifier($htmlPurifierConfig);
		}

		$requestBody = $request->getParsedBody();
		if ($requestBody === null && $bodyOptional)
		{
			return null;
		}
		if (!is_array($requestBody))
		{
			throw new HttpException($request, 'Request body must be a JSON object', 400);
		}

		foreach ($requestBody as $key => &$value)
		{
			// HTMLPurifier removes boolean values (true/false) and arrays, so explicitly keep them
			// Maybe also possible through HTMLPurifier config (http://htmlpurifier.org/live/configdoc/plain.html)
			if (!is_bool($value) && !is_array($value))
			{
				$value = $this->PurifyHtml($value);
			}
		}

		return $requestBody;
	}

	private function PurifyHtml($value): string
	{
		$parts = preg_split('/(<[^>]*>)/', self::$htmlPurifierInstance->purify($value), -1, PREG_SPLIT_DELIM_CAPTURE);

		// Allow some special chars, but only in text (odd parts are tags) and never where `<` would start a tag
		for ($i = 0; $i < count($parts); $i += 2)
		{
			$parts[$i] = str_replace(['&amp;', '&gt;'], ['&', '>'], $parts[$i]);
			$parts[$i] = preg_replace('/&lt;(?=[\s\d=-])/', '<', $parts[$i]);
		}

		return implode('', $parts);
	}
}
