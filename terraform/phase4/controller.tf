resource "random_password" "api_origin" {
  length  = 48
  special = false
}

resource "aws_apigatewayv2_api" "rooms" {
  name          = "${local.name}-rooms"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_stage" "rooms" {
  api_id      = aws_apigatewayv2_api.rooms.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_cloudwatch_log_group" "rooms" {
  name              = "/aws/lambda/${local.room_function_name}"
  retention_in_days = 14
}

resource "aws_iam_role" "rooms" {
  name = local.room_function_name
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "rooms" {
  role = aws_iam_role.rooms.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.rooms.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.rooms.arn
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = aws_ssm_parameter.release.arn
      },
      {
        Effect   = "Allow"
        Action   = ["lambda:RunMicrovm", "lambda:GetMicrovm", "lambda:CreateMicrovmAuthToken", "lambda:TerminateMicrovm"]
        Resource = local.image_arn
      },
      {
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = aws_iam_role.microvm.arn
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
      {
        Effect    = "Allow"
        Action    = "lambda:PassNetworkConnector"
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestedRegion" = local.region } }
      },
    ]
  })
}

resource "aws_lambda_function" "rooms" {
  count = local.controller_configured ? 1 : 0

  function_name     = local.room_function_name
  role              = aws_iam_role.rooms.arn
  runtime           = "nodejs22.x"
  handler           = "rooms.handler"
  architectures     = ["arm64"]
  memory_size       = 256
  timeout           = 25
  s3_bucket         = aws_s3_bucket.releases.id
  s3_key            = var.controller_artifact.key
  s3_object_version = var.controller_artifact.version_id

  lifecycle {
    # The game pipeline publishes controller code after the initial bootstrap.
    ignore_changes = [s3_key, s3_object_version]
  }

  environment {
    variables = {
      API_ORIGIN_SECRET         = random_password.api_origin.result
      PUBLIC_ORIGIN             = local.public_origin
      ROOMS_TABLE               = aws_dynamodb_table.rooms.name
      RELEASE_PARAMETER         = aws_ssm_parameter.release.name
      MICROVM_IMAGE_ARN         = local.image_arn
      HTTP_INGRESS_ARN          = local.http_ingress
      MICROVM_RUNTIME_ROLE_ARN  = aws_iam_role.microvm.arn
      MICROVM_RUNTIME_LOG_GROUP = aws_cloudwatch_log_group.microvm.name
      ROOM_PORT                 = "8080"
      MAX_ACTIVE_ROOMS          = "2"
      MAX_DAILY_ROOMS           = "12"
      CREATION_TIME_ZONE        = "Asia/Tokyo"
      MAX_CREATIONS_PER_IP      = "3"
      IP_WINDOW_SECONDS         = "600"
      WAIT_SECONDS              = "900"
      FINISH_GRACE_SECONDS      = "300"
      MAX_LIFETIME_SECONDS      = "3600"
    }
  }

  depends_on = [aws_iam_role_policy.rooms]
}

resource "aws_apigatewayv2_integration" "rooms" {
  count = local.controller_configured ? 1 : 0

  api_id                 = aws_apigatewayv2_api.rooms.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.rooms[0].invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 29000
}

resource "aws_apigatewayv2_route" "rooms" {
  for_each = local.controller_configured ? toset(["POST /api/rooms", "GET /api/rooms/{id}"]) : toset([])

  api_id    = aws_apigatewayv2_api.rooms.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.rooms[0].id}"
}

resource "aws_lambda_permission" "api" {
  for_each = local.controller_configured ? {
    CreateRoom = "POST/api/rooms"
    ReadRoom   = "GET/api/rooms/*"
  } : {}

  statement_id  = each.key
  principal     = "apigateway.amazonaws.com"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rooms[0].function_name
  source_arn    = "${aws_apigatewayv2_api.rooms.execution_arn}/$default/${each.value}"
}

resource "aws_cloudwatch_event_rule" "sweep" {
  name                = "${local.name}-sweep"
  schedule_expression = "rate(1 minute)"
  state               = local.controller_configured ? "ENABLED" : "DISABLED"
}

resource "aws_lambda_permission" "sweep" {
  count = local.controller_configured ? 1 : 0

  statement_id  = "SweepRooms"
  principal     = "events.amazonaws.com"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rooms[0].function_name
  source_arn    = aws_cloudwatch_event_rule.sweep.arn
}

resource "aws_cloudwatch_event_target" "sweep" {
  count = local.controller_configured ? 1 : 0

  rule = aws_cloudwatch_event_rule.sweep.name
  arn  = aws_lambda_function.rooms[0].arn

  retry_policy {
    maximum_event_age_in_seconds = 60
    maximum_retry_attempts       = 0
  }

  depends_on = [aws_lambda_permission.sweep]
}
