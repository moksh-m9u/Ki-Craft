"""The model clients: the chat model factory (``llm.py``) and the embedding factory (``embed.py``).

Every model call in the project goes through these two modules, so changing a
provider or a model touches only them and ``config/``.
"""
