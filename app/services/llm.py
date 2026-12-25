from functools import lru_cache
from langchain_aws import ChatBedrockConverse
from langchain_core.messages import SystemMessage, HumanMessage
from app.config import settings
from app.services.aws_client import bedrock_client, bedrock_runtime_client

@lru_cache(maxsize=1)
def chat_model():
    # Not ChatBedrock: it builds a new client without our credentials on every
    # call, which adds about 2 seconds outside AWS while boto3 searches for them.
    return ChatBedrockConverse(model=settings.bedrock_chat_model, client=bedrock_runtime_client(),
                               bedrock_client=bedrock_client(), region_name=settings.aws_region, temperature=0)

def respond(system, question):
    output = chat_model().invoke([SystemMessage(content=system), HumanMessage(content=question)]).content
    if isinstance(output, str):
        return output
    if isinstance(output, list):
        return ' '.join(x.get('text', '') for x in output if isinstance(x, dict)).strip()
    return str(output)
